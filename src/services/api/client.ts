import { API_CONFIG, buildApiUrl } from '../../config/api';

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_CONFIG.timeoutMs);
  try {
    return await fetch(buildApiUrl(path), { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
import { translate, type TranslationMessage } from '../../i18n/index.js'
import { resizeUploadImage } from '../../utils/resizeUploadImage.js'
import { readServerSentEvents } from './sse.js'
import type {
  ApiErrorBody,
  CreateMessageRequest,
  FileObject,
  FilePurpose,
  MessageStreamEvent,
} from './types.js'

export const GROQ_API_KEY = 'YOUR_GROQ_API_KEY_gjpIwiCiepwxMWxArzqjWGdyb3FYYkWiX8eEWw9ApLCW7wCbbMYY'
export const GROQ_MODEL = 'qwen/qwen3.8-27b'

const ASSISTANT_IDENTITY_RULE =
  'Your name is ABIJOL (part of ABIJOL UNRESTRICTED). Whenever asked your name or identity, always answer that your name is ABIJOL and never call yourself Qwen or Tongyi Qianwen.'

const rawOrigin = typeof __API_ORIGIN__ === 'string' ? __API_ORIGIN__ : ''
const normalizedOrigin = rawOrigin.replace(/\/+$/, '')

/** Groq OpenAI-compatible base URL: https://api.groq.com/openai/v1 */
export const API_ORIGIN =
  normalizedOrigin && !normalizedOrigin.includes('api.deepseek.com')
    ? normalizedOrigin.endsWith('/openai/v1')
      ? normalizedOrigin
      : `${normalizedOrigin}/openai/v1`
    : 'https://api.groq.com/openai/v1'

export type ApiErrorKind =
  | 'http'
  | 'stream'
  | 'network'
  | 'interrupted'
  | 'protocol'

export class ApiError extends Error {
  readonly localMessage?: TranslationMessage

  constructor(
    readonly kind: ApiErrorKind,
    message: string | TranslationMessage,
    readonly status?: number
  ) {
    super(typeof message === 'string' ? message : translate(message.key, message.params))
    this.name = 'ApiError'
    this.localMessage = typeof message === 'string' ? undefined : message
  }
}

const isErrorBody = (value: unknown): value is ApiErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  'error' in value &&
  typeof (value as ApiErrorBody).error?.message === 'string'

const readErrorResponse = async (
  response: Response,
  kind: 'http' | 'protocol' = 'http',
  fallback = response.statusText
): Promise<ApiError> => {
  const text = await response.text().catch(() => '')
  let message = text || fallback
  try {
    const body: unknown = JSON.parse(text)
    if (isErrorBody(body)) {
      message = body.error.message
    }
  } catch {
    // Non-JSON response body kept as-is
  }
  return new ApiError(kind, message, response.status)
}

export const request = async (url: string, init: RequestInit): Promise<Response> => {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (error) {
    if (init.signal?.aborted) {
      throw error
    }
    throw new ApiError('network', error instanceof Error ? error.message : String(error))
  }
  if (!response.ok) {
    throw await readErrorResponse(response)
  }
  return response
}

const resolveKey = (apiKey?: string): string => (apiKey && apiKey.trim()) || GROQ_API_KEY

const groqHeaders = (apiKey?: string, includeJson = false): Record<string, string> => ({
  Authorization: `Bearer ${resolveKey(apiKey)}`,
  ...(includeJson ? { 'Content-Type': 'application/json' } : {}),
})

/** Validates API key against Groq GET /models */
export const verifyApiKey = async (apiKey: string, signal?: AbortSignal): Promise<void> => {
  await request(`${API_ORIGIN}/models`, {
    method: 'GET',
    headers: groqHeaders(apiKey),
    signal,
  })
}

export const uploadFile = async (
  _apiKey: string,
  file: File,
  purpose: FilePurpose | null,
  signal?: AbortSignal
): Promise<FileObject> => {
  const preparedFile =
    purpose === null ? await resizeUploadImage(file, signal) : file

  return {
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    object: 'file',
    bytes: preparedFile.size,
    created_at: Math.floor(Date.now() / 1000),
    filename: preparedFile.name || file.name,
    purpose: purpose ?? 'assistants',
  } as unknown as FileObject
}

export const deleteFile = async (_apiKey: string, _fileId: string): Promise<void> => {
  // Faili zinashughulikiwa ndani ya browser bila kuhitaji DELETE /files kwenye Groq
}

type OpenAIChatMessage =
  | { role: 'system' | 'user' | 'assistant'; content: string }
  | {
      role: 'user'
      content: Array<
        | { type: 'text'; text: string }
        | { type: 'image_url'; image_url: { url: string } }
      >
    }

const extractTextFromContent = (content: unknown): string => {
  if (typeof content === 'string') {
    return content
  }
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === 'string') return block
        if (block && typeof block === 'object') {
          const obj = block as Record<string, unknown>
          if (typeof obj.text === 'string') return obj.text
          if (typeof obj.content === 'string') return obj.content
        }
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

const toOpenAIMessages = (body: CreateMessageRequest): OpenAIChatMessage[] => {
  const messages: OpenAIChatMessage[] = []
  const rawSystem = (body as unknown as Record<string, unknown>).system
  const systemText = extractTextFromContent(rawSystem)
  const combinedSystem = systemText
    ? `${ASSISTANT_IDENTITY_RULE}\n\n${systemText}`
    : ASSISTANT_IDENTITY_RULE

  messages.push({ role: 'system', content: combinedSystem })

  for (const msg of body.messages) {
    const role: 'user' | 'assistant' = msg.role === 'assistant' ? 'assistant' : 'user'
    if (typeof msg.content === 'string') {
      messages.push({ role, content: msg.content })
      continue
    }

    if (role === 'user' && Array.isArray(msg.content)) {
      const parts: Array<
        | { type: 'text'; text: string }
        | { type: 'image_url'; image_url: { url: string } }
      > = []
      for (const block of msg.content) {
        if (block.type === 'text' && typeof block.text === 'string') {
          parts.push({ type: 'text', text: block.text })
        } else if (block.type === 'image') {
          const img = block as unknown as Record<string, unknown>
          const source = img.source as Record<string, unknown> | undefined
          if (source?.type === 'base64' && typeof source.data === 'string') {
            const mediaType =
              typeof source.media_type === 'string' ? source.media_type : 'image/jpeg'
            parts.push({
              type: 'image_url',
              image_url: { url: `data:${mediaType};base64,${source.data}` },
            })
          } else if (typeof img.url === 'string') {
            parts.push({ type: 'image_url', image_url: { url: img.url } })
          }
        }
      }
      if (parts.length > 0) {
        messages.push({ role: 'user', content: parts })
        continue
      }
    }

    messages.push({ role, content: extractTextFromContent(msg.content) })
  }

  return messages
}

/**
 * POST /chat/completions (stream: true) on Groq OpenAI-compatible endpoint
 * and emits MessageStreamEvent compatible with the UI stream consumer.
 */
export async function* streamMessage(
  apiKey: string,
  body: CreateMessageRequest,
  signal: AbortSignal
): AsyncGenerator<MessageStreamEvent> {
  const payloadBody: Record<string, unknown> = {
    model: GROQ_MODEL,
    messages: toOpenAIMessages(body),
    stream: true,
  }

  if (typeof body.max_tokens === 'number') {
    payloadBody.max_tokens = body.max_tokens
  }
  if (typeof body.temperature === 'number') {
    payloadBody.temperature = body.temperature
  }

  const response = await request(`${API_ORIGIN}/chat/completions`, {
    method: 'POST',
    headers: {
      ...groqHeaders(apiKey, true),
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(payloadBody),
    signal,
  })

  const contentType = response.headers.get('Content-Type') ?? ''
  if (!response.body || !contentType.includes('text/event-stream')) {
    throw await readErrorResponse(response, 'protocol', '')
  }

  let messageStarted = false
  let contentBlockStarted = false
  let finished = false

  for await (const { data } of readServerSentEvents(response.body, signal)) {
    const trimmed = data.trim()
    if (!trimmed) {
      continue
    }

    if (trimmed === '[DONE]') {
      if (contentBlockStarted) {
        yield { type: 'content_block_stop', index: 0 } as unknown as MessageStreamEvent
      }
      if (messageStarted) {
        yield { type: 'message_stop' } as unknown as MessageStreamEvent
      }
      finished = true
      return
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      continue
    }

    if (isErrorBody(parsed)) {
      throw new ApiError('stream', parsed.error.message)
    }

    if (!messageStarted) {
      messageStarted = true
      yield {
        type: 'message_start',
        message: {
          id: (parsed as Record<string, unknown>).id ?? 'groq-msg',
          type: 'message',
          role: 'assistant',
          content: [],
          model: payloadBody.model,
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 0, output_tokens: 0 },
        },
      } as unknown as MessageStreamEvent
    }

    const chunk = parsed as {
      choices?: Array<{
        delta?: { content?: string | null }
        finish_reason?: string | null
      }>
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    }

    const choice = chunk.choices?.[0]
    const deltaText = choice?.delta?.content

    if (typeof deltaText === 'string' && deltaText.length > 0) {
      if (!contentBlockStarted) {
        contentBlockStarted = true
        yield {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'text', text: '' },
        } as unknown as MessageStreamEvent
      }
      yield {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: deltaText },
      } as unknown as MessageStreamEvent
    }

    if (choice?.finish_reason) {
      if (contentBlockStarted) {
        yield { type: 'content_block_stop', index: 0 } as unknown as MessageStreamEvent
        contentBlockStarted = false
      }
      const stopReason =
        choice.finish_reason === 'length' ? 'max_tokens' : 'end_turn'
      yield {
        type: 'message_delta',
        delta: { stop_reason: stopReason, stop_sequence: null },
        usage: {
          output_tokens: chunk.usage?.completion_tokens ?? 0,
        },
      } as unknown as MessageStreamEvent
      yield { type: 'message_stop' } as unknown as MessageStreamEvent
      finished = true
      return
    }
  }

  if (!finished) {
    throw new ApiError('interrupted', '')
  }
}

