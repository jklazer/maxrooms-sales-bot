# MAXROOMS Sales Bot

**AI-powered sales and booking assistant for the MAXROOMS hotel chain.**

An intelligent chatbot that handles the entire guest journey — from answering questions about hotels and rooms to checking real-time availability, processing payments, and confirming bookings — all through Telegram and WhatsApp.

---

## Features

- **Multi-Channel** — Telegram Bot + WhatsApp Business API with unified conversation engine
- **AI-Powered Responses** — GPT-4o with RAG (Retrieval-Augmented Generation) for accurate, context-aware answers about hotels, rooms, amenities, and policies
- **Real-Time Availability & Pricing** — Direct integration with FrontDesk24 PMS for live room availability and dynamic pricing
- **End-to-End Booking** — Room hold -> payment -> confirmation flow, fully automated
- **Smart Lead Management** — Abandoned carts and failed payments automatically create leads in Bitrix24 CRM for sales team follow-up
- **Multi-Language Support** — Serves guests in Russian and English
- **Knowledge Auto-Expansion** — Self-improving knowledge base that identifies unanswered questions and generates new content via AI

---

## Architecture

```
                          +------------------+
                          |     Telegram     |
                          |    Bot API       |
                          +--------+---------+
                                   |
                                   v
+------------------+     +---------+---------+     +------------------+
|   WhatsApp       +---->|                   +---->|   OpenAI GPT-4o  |
|   Business API   |     |   NestJS Backend  |     |   + RAG Pipeline |
+------------------+     |   (Orchestrator)  |     +------------------+
                          |                   |
                          +--+-----+------+--+
                             |     |      |
                    +--------+  +--+--+  +--------+
                    v           v     v           v
             +------+---+ +----+--+ +-+-------+ +-+--------+
             |FrontDesk24| |YooKassa| |Bitrix24| |PostgreSQL|
             |   PMS     | |Payment| |  CRM   | |+ pgvector|
             +----------+ +-------+ +--------+ +----------+
                                                      |
                                                 +----+----+
                                                 |  Redis   |
                                                 | (Cache)  |
                                                 +---------+
```

### Request Flow

```
Guest Message
    |
    v
[Webhook Controller] --> [Message Service] --> [AI Service]
    |                                              |
    |                        +---------------------+
    |                        v
    |                 [RAG Service] -- query --> [pgvector / Qdrant]
    |                        |
    |                        v
    |                 [LLM generates response with context]
    |                        |
    v                        v
[Bot replies with text, inline keyboards, payment links]
```

### Booking Flow

```
1. Guest selects hotel & dates
2. BookingService.getQuotes() --> PMS.getAvailability()
3. Guest selects room
4. BookingService.holdOffer() --> PMS.hold() [5-15 min reservation]
5. PaymentService.createPayment() --> YooKassa
6. Guest pays --> YooKassa webhook --> PaymentController
7. BookingService.onPaymentSuccess() --> PMS.bookRoom()
8. Guest receives confirmation

On failure/timeout:
  --> LeadsService.handleAbandonedCart()
  --> BitrixService.createLead() [for sales team follow-up]
```

---

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Runtime** | Node.js 18+, TypeScript 5.x |
| **Framework** | NestJS 10 (modular architecture, DI) |
| **Database** | PostgreSQL + Prisma ORM + pgvector |
| **Cache** | Redis (dialog context, availability cache, rate limiting) |
| **AI/ML** | OpenAI GPT-4o-mini, RAG pipeline, embeddings |
| **Vector Store** | pgvector (PostgreSQL extension) / Qdrant |
| **PMS** | FrontDesk24 (Shelter Cloud API) |
| **Payments** | YooKassa |
| **CRM** | Bitrix24 |
| **Messaging** | Telegram Bot API, WhatsApp Business API |
| **Process Manager** | PM2 |
| **Containerization** | Docker + Docker Compose |

---

## Project Structure

```
maxrooms-sales-bot/
├── apps/
│   └── orchestrator/           # Main NestJS application
│       └── src/
│           ├── telegram/       # Telegram bot (webhook, polling, state machine)
│           ├── whatsapp/       # WhatsApp Business API integration
│           ├── ai/             # AI service (LLM orchestration)
│           ├── rag/            # RAG pipeline (retrieval, embeddings, search)
│           ├── hotels/         # Hotel catalog & room types
│           ├── booking/        # Booking engine (quotes, holds, confirmations)
│           ├── payment/        # Payment processing (YooKassa)
│           ├── pms/            # PMS connector (FrontDesk24 / Shelter Cloud)
│           ├── bitrix/         # CRM integration (Bitrix24)
│           ├── leads/          # Lead management & abandoned cart recovery
│           ├── redis/          # Redis client & caching layer
│           └── prisma/         # Database service
├── packages/
│   ├── prompts/                # AI system prompts
│   └── schemas/                # Shared Zod validation schemas
├── infra/
│   └── prisma/                 # Prisma schema & migrations
├── src/
│   └── examples/               # Example code snippets (this repo)
├── docker-compose.example.yml
└── .env.example
```

---

## How It Works

### 1. Intelligent Conversation

The bot uses a RAG (Retrieval-Augmented Generation) pipeline to answer guest questions accurately:

1. Guest asks a question (e.g., "Do you have a pool in Rybinsk?")
2. The question is classified by type (AMENITIES, PRICING, LOCATION, etc.)
3. Relevant knowledge chunks are retrieved from the vector database using semantic search
4. The LLM generates a sales-oriented response using the retrieved context
5. If the question can't be answered, it's logged for knowledge base expansion

See [`src/examples/ai.service.example.ts`](src/examples/ai.service.example.ts) for a simplified example.

### 2. Real-Time Booking

The booking engine integrates directly with the FrontDesk24 PMS:

1. **Quote** — Check availability and get dynamic pricing for specific dates
2. **Hold** — Reserve a room for 5-15 minutes while the guest completes payment
3. **Book** — Confirm the reservation after successful payment
4. **Cancel** — Release the hold if payment fails or times out

See [`src/examples/booking.service.example.ts`](src/examples/booking.service.example.ts) for a simplified example.

### 3. Lead Recovery

When a booking doesn't complete (abandoned cart, failed payment), the system automatically:

1. Creates a lead in Bitrix24 CRM with full context (hotel, dates, room, contact info)
2. Notifies the sales team for manual follow-up
3. Tracks conversion metrics through the funnel: `view → quote → hold → pay → confirm`

### 4. Self-Improving Knowledge Base

The `KnowledgeExpansionService` runs on a cron schedule to:

1. Collect unanswered or low-confidence questions
2. Categorize knowledge gaps (LOCATION, SERVICES, PRICE, AMENITIES, POLICIES)
3. Generate new knowledge documents via AI
4. Add them to the vector database for future retrieval

---

## Example Code

This repository contains sanitized example code demonstrating the key patterns:

| File | Description |
|------|-------------|
| [`src/examples/ai.service.example.ts`](src/examples/ai.service.example.ts) | RAG pipeline — how AI generates context-aware responses |
| [`src/examples/booking.service.example.ts`](src/examples/booking.service.example.ts) | Booking flow — quotes, holds, payments, confirmations |
| [`src/examples/telegram.controller.example.ts`](src/examples/telegram.controller.example.ts) | Telegram webhook handling and bot setup |

---

## Screenshots

> Coming soon — screenshots of the bot in action across Telegram and WhatsApp.

| | |
|---|---|
| ![Hotel Selection](docs/screenshots/placeholder-hotel-selection.png) | ![Room Availability](docs/screenshots/placeholder-room-availability.png) |
| Hotel Selection | Room Availability |
| ![Booking Flow](docs/screenshots/placeholder-booking-flow.png) | ![Payment](docs/screenshots/placeholder-payment.png) |
| Booking Flow | Payment Confirmation |

---

## Quick Start (Development)

```bash
# Clone
git clone https://github.com/jklazer/maxrooms-sales-bot.git
cd maxrooms-sales-bot

# Install dependencies
pnpm install

# Configure environment
cp .env.example .env
# Edit .env with your credentials

# Start infrastructure
docker compose -f docker-compose.example.yml up -d

# Run database migrations
cd apps/orchestrator && npx prisma migrate dev

# Start in dev mode
pnpm dev
```

### Environment Variables

```env
# Telegram
TELEGRAM_BOT_TOKEN=your_bot_token
TELEGRAM_USE_POLLING=true

# OpenAI
OPENAI_API_KEY=your_openai_key

# Database
DATABASE_URL=postgresql://user:pass@localhost:5432/maxrooms

# Redis
REDIS_HOST=localhost
REDIS_PORT=6379

# PMS (FrontDesk24 / Shelter Cloud)
SHELTER_HOTEL_MAPPING={"hotel_1":"token_1"}

# Payments (YooKassa)
YOOKASSA_SHOP_ID=your_shop_id
YOOKASSA_SECRET_KEY=your_secret_key

# CRM (Bitrix24)
BITRIX24_BASE_URL=https://your-domain.bitrix24.ru/rest/1/webhook_token/

# WhatsApp Business API
WHATSAPP_TOKEN=your_whatsapp_token
WHATSAPP_PHONE_NUMBER_ID=your_phone_number_id
```

---

## Deployment

```bash
# Build
pnpm build

# Start with PM2
pm2 start dist/src/main.js --name maxrooms-bot

# Or use Docker
docker compose up -d
```

---

## License

Proprietary. Developed for the MAXROOMS hotel chain.

## Contact

- **Project**: MAXROOMS Sales Bot
- **Developer**: [@jklazer](https://github.com/jklazer)
