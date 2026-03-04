/**
 * AI Service — Simplified example of the RAG pipeline
 *
 * This demonstrates how the bot generates context-aware responses
 * using Retrieval-Augmented Generation (RAG) with OpenAI and a vector database.
 *
 * Real implementation includes: proxy support, fallback responses,
 * knowledge expansion triggers, conversation history, and more.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';

// Types for the RAG pipeline
interface DocumentChunk {
  content: string;
  metadata: {
    hotelId?: string;
    category?: string;
    source?: string;
  };
  score: number;
}

enum QuestionType {
  AVAILABILITY = 'AVAILABILITY',
  PRICING = 'PRICING',
  AMENITIES = 'AMENITIES',
  LOCATION = 'LOCATION',
  BOOKING = 'BOOKING',
  GENERAL = 'GENERAL',
}

interface ConversationContext {
  chatId: string;
  hotelId?: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly openai: OpenAI;
  private readonly systemPrompt: string;

  constructor(
    private readonly configService: ConfigService,
    private readonly ragService: any, // RagService — handles vector search
    private readonly hotelsService: any, // HotelsService — hotel catalog
  ) {
    const apiKey = this.configService.get<string>('OPENAI_API_KEY');
    this.openai = new OpenAI({ apiKey });

    // System prompt defines the bot's personality and sales strategy
    this.systemPrompt = `You are a sales assistant for the MAXROOMS hotel chain.
Your goal is to help guests find the perfect room and complete their booking.
Always be helpful, enthusiastic, and guide the conversation toward a reservation.`;
  }

  /**
   * Generate an AI response to a guest message using the RAG pipeline.
   *
   * Flow:
   * 1. Classify the question type
   * 2. Retrieve relevant knowledge chunks from vector DB
   * 3. Build context-enriched prompt
   * 4. Generate response via LLM
   * 5. Track unanswered questions for knowledge expansion
   */
  async generateResponse(
    userMessage: string,
    context: ConversationContext,
  ): Promise<string> {
    // Step 1: Classify the question to optimize retrieval
    const questionType = await this.classifyQuestion(userMessage);
    this.logger.log(`Question classified as: ${questionType}`);

    // Step 2: Retrieve relevant knowledge via semantic search
    const relevantChunks = await this.ragService.search(userMessage, {
      hotelId: context.hotelId,
      category: questionType,
      topK: 5,
      minScore: 0.7,
    });

    // Step 3: Build the context-enriched prompt
    const knowledgeContext = this.buildKnowledgeContext(relevantChunks);

    // Step 4: If a specific hotel is selected, add hotel details
    let hotelContext = '';
    if (context.hotelId) {
      const hotel = await this.hotelsService.getHotel(context.hotelId);
      hotelContext = `\nCurrent hotel: ${hotel.name} (${hotel.city})
Rooms: ${hotel.roomTypes.map((r: any) => r.name).join(', ')}`;
    }

    // Step 5: Generate response via LLM
    const completion = await this.openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content: `${this.systemPrompt}\n\n## Knowledge Base:\n${knowledgeContext}${hotelContext}`,
        },
        ...context.history.slice(-10), // Last 10 messages for context
        { role: 'user', content: userMessage },
      ],
      temperature: 0.7,
      max_tokens: 1000,
    });

    const response = completion.choices[0]?.message?.content || '';

    // Step 6: Track low-confidence responses for knowledge expansion
    if (relevantChunks.length === 0 || relevantChunks[0].score < 0.75) {
      await this.trackUnansweredQuestion(userMessage, questionType, context);
    }

    return response;
  }

  /**
   * Classify the question type to optimize vector search.
   * Uses a lightweight LLM call with function calling.
   */
  private async classifyQuestion(message: string): Promise<QuestionType> {
    const completion = await this.openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content: 'Classify the hotel guest question into one category.',
        },
        { role: 'user', content: message },
      ],
      tools: [
        {
          type: 'function',
          function: {
            name: 'classify',
            parameters: {
              type: 'object',
              properties: {
                category: {
                  type: 'string',
                  enum: Object.values(QuestionType),
                },
              },
              required: ['category'],
            },
          },
        },
      ],
      tool_choice: { type: 'function', function: { name: 'classify' } },
    });

    const toolCall = completion.choices[0]?.message?.tool_calls?.[0];
    if (toolCall) {
      const args = JSON.parse(toolCall.function.arguments);
      return args.category as QuestionType;
    }

    return QuestionType.GENERAL;
  }

  /**
   * Build a formatted knowledge context string from retrieved chunks.
   */
  private buildKnowledgeContext(chunks: DocumentChunk[]): string {
    if (chunks.length === 0) {
      return 'No specific knowledge found. Use your general knowledge about the hotel chain.';
    }

    return chunks
      .map(
        (chunk, i) =>
          `[${i + 1}] (score: ${chunk.score.toFixed(2)}, source: ${chunk.metadata.source || 'knowledge_base'})\n${chunk.content}`,
      )
      .join('\n\n');
  }

  /**
   * Track unanswered questions for the Knowledge Expansion Service.
   * These are processed on a cron schedule to auto-generate new knowledge.
   */
  private async trackUnansweredQuestion(
    question: string,
    type: QuestionType,
    context: ConversationContext,
  ): Promise<void> {
    this.logger.warn(
      `Low-confidence response for question type ${type}: "${question.substring(0, 100)}"`,
    );

    // In production, this saves to the database for batch processing
    // by the KnowledgeExpansionService (runs every 6 hours)
  }
}
