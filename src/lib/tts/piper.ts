"use client";

import {
  idbGetVoiceResponse,
  idbHasVoiceAssets,
  idbPutVoiceResponse,
} from "@/lib/tts/piper-voice-storage";

export type PiperVoiceId = "amy_low" | "ryan_high";

export const PIPER_VOICES: Record<
  PiperVoiceId,
  { label: string; modelId: string }
> = {
  amy_low: { label: "Amy (low)", modelId: "en_US-amy-low" },
  ryan_high: { label: "Ryan (high)", modelId: "en_US-ryan-high" },
};

const VOICE_KEY = "pv-tts-voice";
const MUTE_KEY = "pv-tts-muted";
const ENABLED_KEY = "pv-tts-enabled";
const PIPER_CACHE = "houseno14-piper-v1";
const HF_VOICE_BASE =
  "https://huggingface.co/rhasspy/piper-voices/resolve/main/";

let currentAudio: HTMLAudioElement | null = null;
let enginePromise: Promise<unknown> | null = null;
const loadedVoices = new Set<string>();

/** Serial announcement chain — only one speak runs at a time. */
let announceChain: Promise<void> = Promise.resolve();

function canUseStorage() {
  return typeof window !== "undefined" && typeof localStorage !== "undefined";
}

export function getTtsVoice(): PiperVoiceId {
  if (!canUseStorage()) return "ryan_high";
  const raw = localStorage.getItem(VOICE_KEY);
  if (raw === "amy_low" || raw === "ryan_high") return raw;
  return "ryan_high";
}

export function setTtsVoice(voice: PiperVoiceId) {
  if (!canUseStorage()) return;
  localStorage.setItem(VOICE_KEY, voice);
}

export function isTtsMuted(): boolean {
  if (!canUseStorage()) return false;
  return localStorage.getItem(MUTE_KEY) === "1";
}

export function setTtsMuted(muted: boolean) {
  if (!canUseStorage()) return;
  localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
}

/** TV autoplay unlock — user must click Enable once. */
export function isTtsEnabled(): boolean {
  if (!canUseStorage()) return false;
  return localStorage.getItem(ENABLED_KEY) === "1";
}

export function setTtsEnabled(enabled: boolean) {
  if (!canUseStorage()) return;
  localStorage.setItem(ENABLED_KEY, enabled ? "1" : "0");
}

export function joinPlayerNames(names: string[]): string {
  const cleaned = names.map((n) => n.trim()).filter(Boolean);
  if (cleaned.length === 0) return "players";
  if (cleaned.length === 1) return cleaned[0];
  if (cleaned.length === 2) return `${cleaned[0]} and ${cleaned[1]}`;
  return `${cleaned.slice(0, -1).join(", ")}, and ${cleaned[cleaned.length - 1]}`;
}

/**
 * Court-gated call script. Returns null if courtName is missing
 * (never announce without a real court).
 */
export function buildMatchAnnouncement(input: {
  courtName: string;
  teamA: string[];
  teamB: string[];
}): string | null {
  const court = input.courtName.trim();
  if (!court) return null;

  return `${joinPlayerNames(input.teamA)} versus ${joinPlayerNames(input.teamB)}. Please proceed to ${court}.`;
}

function stopPlayback() {
  if (typeof window !== "undefined" && window.speechSynthesis) {
    window.speechSynthesis.cancel();
  }
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.src = "";
    currentAudio = null;
  }
}

function speakWithBrowserAndWait(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || !window.speechSynthesis) {
      resolve();
      return;
    }
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.95;
    utter.onend = () => resolve();
    utter.onerror = () => resolve();
    window.speechSynthesis.speak(utter);
  });
}

function playAudioAndWait(audio: HTMLAudioElement, url: string): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      URL.revokeObjectURL(url);
      if (currentAudio === audio) currentAudio = null;
      resolve();
    };
    audio.onended = finish;
    audio.onerror = finish;
    void audio.play().catch(() => finish());
  });
}

type PiperFetchProgress = (loaded: number, total: number) => void;

let fetchProgressListener: PiperFetchProgress | null = null;

function piperVoiceAssetUrls(modelId: string): { onnx: string; json: string } {
  const parts = modelId.split("-");
  const lang = parts[0]?.split("_")[0] ?? "en";
  const stem = `${HF_VOICE_BASE}${lang}/${parts.join("/")}/${parts.join("-")}`;
  return { onnx: `${stem}.onnx`, json: `${stem}.onnx.json` };
}

export function piperVoiceOnnxUrl(modelId: string): string {
  return piperVoiceAssetUrls(modelId).onnx;
}

function voiceAssetUrlsForId(voiceId?: PiperVoiceId) {
  const modelId = PIPER_VOICES[voiceId ?? getTtsVoice()].modelId;
  return piperVoiceAssetUrls(modelId);
}

export async function hasCachedPiperVoice(
  voiceId?: PiperVoiceId
): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const { onnx, json } = voiceAssetUrlsForId(voiceId);

  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(PIPER_CACHE);
      const [onnxHit, jsonHit] = await Promise.all([
        cache.match(onnx),
        cache.match(json),
      ]);
      if (onnxHit && jsonHit) return true;
    } catch {
      // fall through to IDB
    }
  }

  return idbHasVoiceAssets([onnx, json]);
}

function concatChunks(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

async function bufferWithProgress(
  url: string,
  res: Response
): Promise<Response> {
  if (!res.body) {
    return new Response(await res.arrayBuffer(), {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    });
  }

  const total = Number(res.headers.get("Content-Length") ?? 0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    if (url.endsWith(".onnx") && total > 0) {
      fetchProgressListener?.(loaded, total);
    }
  }

  const body = concatChunks(chunks);
  return new Response(body.buffer as ArrayBuffer, {
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
  });
}

async function fetchThroughCache(url: string): Promise<Response> {
  let cache: Cache | null = null;
  try {
    if (typeof caches !== "undefined") {
      cache = await caches.open(PIPER_CACHE);
      const hit = await cache.match(url);
      if (hit) return hit;
    }
  } catch {
    cache = null;
  }

  const idbHit = await idbGetVoiceResponse(url);
  if (idbHit?.ok) return idbHit;

  const res = await fetch(url);
  if (!res.ok) throw new Error("Could not fetch: " + url);

  const buffered = await bufferWithProgress(url, res);
  if (buffered.ok) {
    if (cache) {
      try {
        await cache.put(url, buffered.clone());
      } catch {
        // Quota or opaque response — still usable this session.
      }
    }
    void idbPutVoiceResponse(url, buffered);
  }
  return buffered;
}

/** Matches piper-tts-web FetchProvider: JSON for .json, blob URL otherwise. */
class CachedFetchProvider {
  #memory = new Map<string, unknown>();
  #blobs: string[] = [];

  destroy() {
    for (const url of this.#blobs) URL.revokeObjectURL(url);
    this.#blobs = [];
    this.#memory.clear();
  }

  async fetch(url: string) {
    const cached = this.#memory.get(url);
    if (cached !== undefined) return cached;

    const res = await fetchThroughCache(url);
    const value = url.endsWith(".json")
      ? await res.json()
      : URL.createObjectURL(await res.blob());
    if (typeof value === "string" && value.startsWith("blob:")) {
      this.#blobs.push(value);
    }
    this.#memory.set(url, value);
    return value;
  }
}

async function getEngine() {
  if (!enginePromise) {
    enginePromise = (async () => {
      // Native dynamic import from /public — avoids bundling the ~45MB package
      // which overflows webpack's parser/minifier during `next build`.
      const load = new Function(
        "return import('/piper-tts-web.js')"
      ) as () => Promise<typeof import("piper-tts-web")>;
      const mod = await load();
      const provider = new CachedFetchProvider();
      return new mod.PiperWebEngine({
        voiceProvider: new mod.HuggingFaceVoiceProvider({ provider }),
        phonemizeRuntime: new mod.PhonemizeWebRuntime({ provider }),
      });
    })().catch((err) => {
      enginePromise = null;
      throw err;
    });
  }
  return enginePromise;
}

type LoadingCallback = (voiceLabel: string) => void;
type ProgressCallback = (progress: number) => void;

type PiperEngine = {
  generate: (
    text: string,
    voice: string,
    speaker?: number
  ) => Promise<{ file: Blob }>;
};

export type MatchAnnounceInput = {
  id: string;
  courtName: string;
  teamA: string[];
  teamB: string[];
};

let preloadPromise: Promise<void> | null = null;

export type PiperBootPhase = "idle" | "loading" | "ready" | "error";

export type PiperBootState = {
  phase: PiperBootPhase;
  progress: number;
  fromCache: boolean;
  voiceLabel?: string;
};

const bootListeners = new Set<(state: PiperBootState) => void>();

let bootState: PiperBootState = {
  phase: "idle",
  progress: 0,
  fromCache: false,
};

function emitBoot(patch: Partial<PiperBootState>) {
  bootState = { ...bootState, ...patch };
  for (const listener of bootListeners) listener(bootState);
}

export function getPiperBootState(): PiperBootState {
  return bootState;
}

export function subscribePiperBoot(
  listener: (state: PiperBootState) => void
): () => void {
  listener(bootState);
  bootListeners.add(listener);
  return () => bootListeners.delete(listener);
}

let backgroundBootPromise: Promise<void> | null = null;

/**
 * Idempotent TV background warm — updates subscribePiperBoot state.
 */
export function startPiperBackgroundBoot(opts?: {
  /** When true, enable announcements after successful warm (TV kiosk). */
  enableTtsOnSuccess?: boolean;
}): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();

  if (bootState.phase === "ready" || bootState.phase === "error") {
    return Promise.resolve();
  }

  if (backgroundBootPromise) return backgroundBootPromise;

  const voiceKey = getTtsVoice();
  const voice = PIPER_VOICES[voiceKey];

  backgroundBootPromise = (async () => {
    emitBoot({
      phase: "loading",
      progress: 0.05,
      voiceLabel: voice.label,
    });

    try {
      const cached = await hasCachedPiperVoice(voiceKey);
      emitBoot({ fromCache: cached, progress: cached ? 0.35 : 0.1 });

      await preloadPiperVoice({
        onLoading: (label) => emitBoot({ voiceLabel: label }),
        onProgress: cached
          ? undefined
          : (frac) => {
              emitBoot({ progress: 0.1 + frac * 0.85, fromCache: false });
            },
      });

      emitBoot({ phase: "ready", progress: 1, fromCache: cached });
      if (opts?.enableTtsOnSuccess !== false) {
        setTtsEnabled(true);
      }
    } catch {
      emitBoot({ phase: "error", progress: 1 });
      if (opts?.enableTtsOnSuccess !== false) {
        setTtsEnabled(true);
      }
    }
  })().finally(() => {
    backgroundBootPromise = null;
  });

  return backgroundBootPromise;
}

/**
 * Warm Piper engine + selected voice model without playing audio.
 * Persists ONNX/json in Cache Storage so later TV loads skip HuggingFace.
 */
export async function preloadPiperVoice(opts?: {
  onLoading?: LoadingCallback;
  /** 0–1 while the voice ONNX is downloading (cache miss). */
  onProgress?: ProgressCallback;
}): Promise<void> {
  if (typeof window === "undefined") return;

  const voiceKey = getTtsVoice();
  const voice = PIPER_VOICES[voiceKey];
  const modelId = voice.modelId;

  if (loadedVoices.has(modelId) && enginePromise) return;

  if (!preloadPromise) {
    preloadPromise = (async () => {
      if (!loadedVoices.has(modelId)) {
        opts?.onLoading?.(voice.label);
      }

      if (opts?.onProgress) {
        fetchProgressListener = (loaded, total) => {
          if (total > 0) opts.onProgress?.(Math.min(1, loaded / total));
        };
      }

      try {
        const engine = (await getEngine()) as PiperEngine;
        const response = await engine.generate("Ready.", modelId, 0);
        loadedVoices.add(modelId);
        opts?.onProgress?.(1);
        // Discard blob — warmup only, no playback
        void response.file;
      } finally {
        fetchProgressListener = null;
      }
    })().finally(() => {
      preloadPromise = null;
    });
  } else if (opts?.onLoading && !loadedVoices.has(modelId)) {
    opts.onLoading(voice.label);
  }

  await preloadPromise;
}

/**
 * Speak text with Piper (Amy/Ryan). Resolves when playback finishes.
 * Returns false if muted or skipped.
 */
export async function speakText(
  text: string,
  opts?: {
    requireEnabled?: boolean;
    onLoading?: LoadingCallback;
    /** When true (default for direct calls), stop any current audio first. */
    interrupt?: boolean;
  }
): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (isTtsMuted()) return false;
  if (opts?.requireEnabled && !isTtsEnabled()) return false;

  const trimmed = text.trim();
  if (!trimmed) return false;

  if (opts?.interrupt !== false) {
    stopPlayback();
  }

  const voiceKey = getTtsVoice();
  const voice = PIPER_VOICES[voiceKey];
  const modelId = voice.modelId;

  try {
    if (!loadedVoices.has(modelId)) {
      opts?.onLoading?.(voice.label);
    }

    const engine = (await getEngine()) as PiperEngine;

    const response = await engine.generate(trimmed, modelId, 0);
    loadedVoices.add(modelId);

    const url = URL.createObjectURL(response.file);
    const audio = new Audio(url);
    currentAudio = audio;
    await playAudioAndWait(audio, url);
    return true;
  } catch {
    await speakWithBrowserAndWait(trimmed);
    return true;
  }
}

export async function speakMatchAnnouncement(
  input: {
    courtName: string;
    teamA: string[];
    teamB: string[];
  },
  opts?: {
    requireEnabled?: boolean;
    onLoading?: LoadingCallback;
    interrupt?: boolean;
  }
): Promise<boolean> {
  const text = buildMatchAnnouncement(input);
  if (!text) return false;
  return speakText(text, opts);
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Enqueue match announcements to play one-by-one.
 * Items without a court name are skipped (court-gated).
 * Optional onStart/onComplete drive the focused VS overlay.
 */
export function enqueueMatchAnnouncements(
  items: MatchAnnounceInput[],
  opts?: {
    requireEnabled?: boolean;
    onLoading?: LoadingCallback;
    onStart?: (item: MatchAnnounceInput) => void;
    onItemDone?: (item: MatchAnnounceInput) => void;
    onQueueDone?: () => void;
    pauseBetweenMs?: number;
  }
): Promise<void> {
  const unique = items.filter((item, index, arr) => {
    if (!item.courtName?.trim()) return false;
    return arr.findIndex((x) => x.id === item.id) === index;
  });

  if (unique.length === 0) return Promise.resolve();

  const run = async () => {
    for (const item of unique) {
      opts?.onStart?.(item);
      await speakMatchAnnouncement(
        {
          courtName: item.courtName,
          teamA: item.teamA,
          teamB: item.teamB,
        },
        {
          requireEnabled: opts?.requireEnabled,
          onLoading: opts?.onLoading,
          interrupt: false,
        }
      );
      opts?.onItemDone?.(item);
      await delay(opts?.pauseBetweenMs ?? 800);
    }
    opts?.onQueueDone?.();
  };

  announceChain = announceChain.then(run, run);
  return announceChain;
}
