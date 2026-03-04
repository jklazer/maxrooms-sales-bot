/**
 * Booking Service — Simplified example of the booking engine
 *
 * This demonstrates the full booking lifecycle:
 * Quote -> Hold -> Payment -> Confirmation (or Lead on failure)
 *
 * Real implementation includes: double-booking prevention, hold expiry monitoring,
 * retry logic, detailed Bitrix24 lead creation, and more.
 */

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

// Simplified types
interface QuoteRequest {
  hotel_id: string;
  checkin: string; // ISO date
  checkout: string; // ISO date
  adults: number;
  children?: number;
}

interface Offer {
  room_type_id: string;
  room_name: string;
  price: number; // in kopecks (1/100 of ruble)
  currency: string;
  available: boolean;
  tariff_id?: string;
  signature?: string; // PMS-specific booking signature
}

interface HoldResult {
  hold_token: string;
  expires_at: string; // ISO datetime
  offer: Offer;
}

interface Booking {
  id: string;
  confirmationNo: string;
  hotelId: string;
  roomTypeId: string;
  checkin: Date;
  checkout: Date;
  amount: number;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED';
  holdToken?: string;
  paymentId?: string;
}

@Injectable()
export class BookingService implements OnModuleInit {
  private readonly logger = new Logger(BookingService.name);

  constructor(
    private readonly pmsService: any, // PmsService — FrontDesk24 connector
    private readonly paymentService: any, // PaymentService — YooKassa
    private readonly leadsService: any, // LeadsService — abandoned cart handling
    private readonly bitrixService: any, // BitrixService — CRM integration
    private readonly prisma: any, // PrismaService — database
    private readonly eventEmitter: EventEmitter2,
  ) {}

  onModuleInit() {
    // Subscribe to payment events
    this.eventEmitter.on('payment.success', (data) => {
      this.onPaymentSuccess(data.payment_id, data.metadata);
    });

    this.eventEmitter.on('payment.failed', (data) => {
      this.onPaymentFailedOrExpired({
        paymentId: data.payment_id,
        holdToken: data.metadata?.hold_token,
        reason: 'payment_failed',
        channel: data.metadata?.channel || 'telegram',
        chatId: data.metadata?.chatId,
      });
    });

    // Monitor expired holds (every 60 seconds)
    setInterval(() => this.checkExpiredHolds(), 60_000);
  }

  // ─── STEP 1: Get available rooms and prices ──────────────────────

  /**
   * Query the PMS for real-time availability and pricing.
   * Returns a list of available room offers for the requested dates.
   */
  async getQuotes(request: QuoteRequest): Promise<Offer[]> {
    this.logger.log(
      `Getting quotes: hotel=${request.hotel_id}, dates=${request.checkin} - ${request.checkout}`,
    );

    // FrontDesk24 API call via the PMS connector
    const offers = await this.pmsService.getAvailability(request);

    this.logger.log(`Found ${offers.length} available rooms`);
    return offers;
  }

  // ─── STEP 2: Reserve the room (hold) ─────────────────────────────

  /**
   * Place a temporary hold on a room (5-15 minutes).
   * This prevents double-booking while the guest completes payment.
   */
  async holdOffer(
    offer: Offer,
    checkin: string,
    checkout: string,
  ): Promise<HoldResult> {
    this.logger.log(`Holding room: ${offer.room_type_id}`);

    // Check for overlapping bookings in our database (double-booking prevention)
    const overlapping = await this.prisma.booking.findMany({
      where: {
        roomTypeId: offer.room_type_id,
        status: { in: ['PENDING', 'CONFIRMED'] },
        OR: [
          { checkin: { lte: new Date(checkin) }, checkout: { gt: new Date(checkin) } },
          { checkin: { lt: new Date(checkout) }, checkout: { gte: new Date(checkout) } },
        ],
      },
    });

    if (overlapping.length > 0) {
      throw new Error('Room is already booked for these dates. Please choose different dates.');
    }

    // Create hold in PMS
    const holdResult = await this.pmsService.holdOffer(offer);

    // Save hold to database
    await this.prisma.offerHold.create({
      data: {
        holdToken: holdResult.hold_token,
        roomTypeId: offer.room_type_id,
        price: offer.price,
        expiresAt: new Date(holdResult.expires_at),
        metadata: JSON.stringify(offer),
      },
    });

    return holdResult;
  }

  // ─── STEP 3: Create payment ──────────────────────────────────────

  /**
   * Create a payment via YooKassa and return the payment link.
   * The guest receives this link in the chat to complete the payment.
   */
  async createBookingPayment(
    holdResult: HoldResult,
    channel: 'telegram' | 'whatsapp',
    chatId: string,
  ): Promise<{ paymentUrl: string; paymentId: string }> {
    const amountInRubles = holdResult.offer.price / 100; // Convert from kopecks

    const payment = await this.paymentService.createPayment({
      amount: amountInRubles,
      currency: 'RUB',
      description: `Booking: ${holdResult.offer.room_name}`,
      metadata: {
        hold_token: holdResult.hold_token,
        room_type_id: holdResult.offer.room_type_id,
        channel,
        chatId,
      },
    });

    return {
      paymentUrl: payment.confirmation.confirmation_url,
      paymentId: payment.id,
    };
  }

  // ─── STEP 4: Handle successful payment ───────────────────────────

  /**
   * Called when YooKassa webhook confirms successful payment.
   * Creates the actual booking in the PMS.
   */
  private async onPaymentSuccess(
    paymentId: string,
    metadata: any,
  ): Promise<void> {
    this.logger.log(`Payment success: ${paymentId}`);

    // Retrieve the hold details
    const hold = await this.prisma.offerHold.findUnique({
      where: { holdToken: metadata.hold_token },
    });

    if (!hold) {
      this.logger.error(`Hold not found for token: ${metadata.hold_token}`);
      return;
    }

    // Create the actual booking in FrontDesk24 PMS
    const booking = await this.pmsService.bookRoom({
      holdToken: hold.holdToken,
      offer: JSON.parse(hold.metadata),
    });

    // Save confirmed booking to database
    await this.prisma.booking.create({
      data: {
        confirmationNo: booking.confirmation_no,
        hotelId: metadata.hotel_id,
        roomTypeId: hold.roomTypeId,
        checkin: hold.checkin,
        checkout: hold.checkout,
        amount: hold.price,
        status: 'CONFIRMED',
        paymentId,
        holdToken: hold.holdToken,
      },
    });

    // Update Bitrix24 lead status
    if (metadata.bitrix_lead_id) {
      await this.bitrixService.updateLead(metadata.bitrix_lead_id, {
        status: 'WON',
        comments: `Booking confirmed: ${booking.confirmation_no}`,
      });
    }

    this.logger.log(`Booking confirmed: ${booking.confirmation_no}`);
  }

  // ─── STEP 5: Handle failure / abandoned cart ─────────────────────

  /**
   * Called when payment fails, times out, or hold expires.
   * Creates a lead in Bitrix24 for the sales team to follow up.
   */
  private async onPaymentFailedOrExpired(data: {
    paymentId?: string;
    holdToken?: string;
    reason: string;
    channel: string;
    chatId: string;
  }): Promise<void> {
    this.logger.warn(
      `Booking failed: reason=${data.reason}, payment=${data.paymentId}`,
    );

    // Create a lead for manual follow-up
    await this.leadsService.handleAbandonedCart({
      channel: data.channel,
      chatId: data.chatId,
      holdToken: data.holdToken,
      reason: data.reason,
    });
  }

  // ─── Hold expiry monitor ─────────────────────────────────────────

  /**
   * Periodically checks for expired holds and triggers lead creation.
   * Runs every 60 seconds via setInterval in onModuleInit.
   */
  private async checkExpiredHolds(): Promise<void> {
    const expiredHolds = await this.prisma.offerHold.findMany({
      where: {
        expiresAt: { lte: new Date() },
        processed: false,
      },
    });

    for (const hold of expiredHolds) {
      await this.onPaymentFailedOrExpired({
        holdToken: hold.holdToken,
        reason: 'hold_expired',
        channel: hold.channel || 'telegram',
        chatId: hold.chatId || '',
      });

      await this.prisma.offerHold.update({
        where: { id: hold.id },
        data: { processed: true },
      });
    }
  }
}
