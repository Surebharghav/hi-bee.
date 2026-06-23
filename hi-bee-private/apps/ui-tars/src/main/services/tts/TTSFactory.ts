import { logger } from '@main/logger';
import { TTSRequest, TTSResult } from './TTSProvider';
import { ElevenLabsProvider } from './ElevenLabsProvider';
import { GoogleTTSProvider } from './GoogleTTSProvider';
import { AzureTTSProvider } from './AzureTTSProvider';
import { azureSpeechKey, azureSpeechRegion } from '@main/env';

export class TTSFactory {
  private static azureTts = new AzureTTSProvider();
  private static googleTts = new GoogleTTSProvider();

  static async synthesizeSpeech(request: TTSRequest): Promise<TTSResult> {
    try {
      if (azureSpeechKey && azureSpeechRegion) {
        return await this.azureTts.synthesizeSpeech(request);
      } else {
        logger.warn('[TTSFactory] AZURE_SPEECH_KEY or AZURE_SPEECH_REGION not found. Falling back to Google TTS.');
        return await this.googleTts.synthesizeSpeech(request);
      }
    } catch (err) {
      logger.warn('[TTSFactory] Primary TTS provider failed, falling back to Google TTS...', err);
      // Fallback
      return await this.googleTts.synthesizeSpeech(request);
    }
  }
}
