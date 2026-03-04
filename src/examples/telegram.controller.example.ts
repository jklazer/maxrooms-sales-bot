/**
 * Telegram Controller — Simplified example of webhook handling
 *
 * This demonstrates how the bot receives and processes Telegram updates.
 * The real implementation uses a full state machine in TelegramService
 * with inline keyboards, callback queries, calendar widgets, and more.
 */

import { Controller, Post, Body, Get, Query, Logger } from '@nestjs/common';

// Simplified Telegram update types
interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from: { id: number; first_name: string; language_code?: string };
    chat: { id: number; type: string };
    text?: string;
    date: number;
  };
  callback_query?: {
    id: string;
    from: { id: number; first_name: string };
    message: { chat: { id: number } };
    data: string; // e.g., "hotel_1", "room_standard", "date_2025-03-15"
  };
}

@Controller('telegram')
export class TelegramController {
  private readonly logger = new Logger(TelegramController.name);

  constructor(
    private readonly telegramService: any, // TelegramService
  ) {}

  /**
   * Webhook endpoint for receiving Telegram updates.
   * Telegram sends POST requests here for every message, callback, etc.
   */
  @Post('webhook')
  async webhook(@Body() update: TelegramUpdate) {
    this.logger.log(`Received update: ${update.update_id}`);

    // Route to the appropriate handler
    if (update.message?.text) {
      await this.handleTextMessage(update);
    } else if (update.callback_query) {
      await this.handleCallbackQuery(update);
    }

    // Always return 200 to Telegram (otherwise it retries)
    return { ok: true };
  }

  /**
   * Handle text messages from users.
   * The bot uses AI to respond to free-text questions,
   * and recognizes commands like /start, /help, /book.
   */
  private async handleTextMessage(update: TelegramUpdate): Promise<void> {
    const message = update.message!;
    const chatId = message.chat.id;
    const text = message.text || '';

    // Handle commands
    if (text === '/start') {
      await this.telegramService.sendWelcome(chatId, message.from.first_name);
      return;
    }

    if (text === '/hotels') {
      await this.telegramService.sendHotelList(chatId);
      return;
    }

    // For regular text, use the AI service to generate a response
    await this.telegramService.handleUserMessage(chatId, text);
  }

  /**
   * Handle inline keyboard button presses (callback queries).
   *
   * Callback data follows a prefix convention:
   * - "hotel_{id}"     — Hotel selected
   * - "room_{id}"      — Room type selected
   * - "date_{iso}"     — Date selected from calendar
   * - "guests_{n}"     — Number of guests selected
   * - "confirm_hold"   — Confirm room hold
   * - "pay_{token}"    — Proceed to payment
   */
  private async handleCallbackQuery(update: TelegramUpdate): Promise<void> {
    const callback = update.callback_query!;
    const chatId = callback.message.chat.id;
    const data = callback.data;

    this.logger.log(`Callback: ${data} from chat ${chatId}`);

    // Route based on callback data prefix
    if (data.startsWith('hotel_')) {
      const hotelId = data.replace('hotel_', '');
      await this.telegramService.onHotelSelected(chatId, hotelId);
    } else if (data.startsWith('room_')) {
      const roomTypeId = data.replace('room_', '');
      await this.telegramService.onRoomSelected(chatId, roomTypeId);
    } else if (data.startsWith('date_')) {
      const date = data.replace('date_', '');
      await this.telegramService.onDateSelected(chatId, date);
    } else if (data === 'confirm_hold') {
      await this.telegramService.onConfirmHold(chatId);
    } else if (data.startsWith('pay_')) {
      const holdToken = data.replace('pay_', '');
      await this.telegramService.onProceedToPayment(chatId, holdToken);
    }

    // Answer the callback query to remove the "loading" indicator
    await this.telegramService.answerCallbackQuery(callback.id);
  }

  /**
   * Endpoint to set the Telegram webhook URL.
   * Call this once during deployment to register the webhook.
   *
   * Usage: GET /telegram/set-webhook?url=https://your-domain.com/api/telegram/webhook
   */
  @Get('set-webhook')
  async setWebhook(@Query('url') url: string) {
    const webhookUrl =
      url || process.env.WEBHOOK_URL || 'https://your-domain.com/api/telegram/webhook';

    try {
      const result = await this.telegramService.setWebhook(webhookUrl);
      return { success: true, url: webhookUrl, result };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  }

  /**
   * Health check / bot info endpoint.
   */
  @Get('me')
  async getBotInfo() {
    return this.telegramService.getBotInfo();
  }
}
