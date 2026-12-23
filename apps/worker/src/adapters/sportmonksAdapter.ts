import {
  type CricketProviderAdapter,
  type ExternalMatchSummary,
  type ProviderFetchResult,
} from './types.js';

export class SportmonksAdapter implements CricketProviderAdapter {
  public readonly source = 'SPORTMONKS' as const;

  constructor(private readonly _apiToken: string) {}

  async fetchMatches(): Promise<ExternalMatchSummary[]> {
    throw new Error('SportmonksAdapter requires a configured paid/trial Sportmonks plan');
  }

  async fetchMatchDeliveries(
    _externalId: string,
    _options?: { bbbEnabled?: boolean; sinceCursor?: string },
  ): Promise<ProviderFetchResult> {
    throw new Error('SportmonksAdapter requires a configured paid/trial Sportmonks plan');
  }
}
