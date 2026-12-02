declare module "piper-tts-web" {
  export class FetchProvider {
    fetch(url: string): Promise<unknown>;
    destroy(): void;
  }

  export class HuggingFaceVoiceProvider {
    constructor(options?: {
      provider?: unknown;
      baseUrl?: string;
      separator?: string;
    });
    fetch(voice: string): Promise<unknown>;
    destroy(): void;
  }

  export class PhonemizeWebRuntime {
    constructor(options?: { provider?: unknown; basePath?: string });
    destroy(): void;
  }

  export class PiperWebEngine {
    constructor(options?: {
      voiceProvider?: unknown;
      phonemizeRuntime?: unknown;
      onnxRuntime?: unknown;
      expressionRuntime?: unknown;
    });
    generate(
      text: string,
      voice: string,
      speaker?: number
    ): Promise<{ file: Blob; duration: number; phonemeData: unknown }>;
    destroy(): void;
  }
}
