import { describe, expect, it } from 'vitest';
import { SAMPLE_COVER_VIDEOS } from './sample-cover-band-data';
import {
  analyzeYouTubeCatalog,
  fitMultipleLinearRegression,
  mean,
  median,
  pearsonCorrelation,
  percentile,
  spearmanRankCorrelation,
  type YouTubeStudioVideoRow,
} from './youtube_studio_stats_engine';

const TODAY = new Date('2025-01-01T00:00:00Z');
const daysAgo = (days: number) => new Date(TODAY.getTime() - days * 86_400_000).toISOString().slice(0, 10);

const video = (videoId: string, days: number, views: number, rest: Partial<YouTubeStudioVideoRow> = {}) => ({
  videoId,
  videoTitle: videoId,
  publishDate: daysAgo(days),
  durationSeconds: 100,
  views,
  watchTimeHours: 1,
  subscribersNet: 1,
  averageViewDurationSeconds: 50,
  impressions: 1000,
  impressionsCtrPct: 10,
  ...rest,
});

const analyze = (videos: YouTubeStudioVideoRow[]) => {
  const result = analyzeYouTubeCatalog(videos, TODAY);
  return { ...result, byId: new Map(result.videos.map((v) => [v.videoId, v])) };
};

describe('descriptive statistics', () => {
  it('computes the mean, the median and percentiles', () => {
    expect(mean([1, 2, 6])).toBe(3);
    expect(median([9, 1, 5])).toBe(5);
    expect(median([10, 1, 2, 3])).toBe(2.5);
    expect(percentile([40, 10, 30, 20], 50)).toBe(25);
    expect(percentile([40, 10, 30, 20], 0)).toBe(10);
    expect(percentile([40, 10, 30, 20], 100)).toBe(40);
  });

  it('returns 0 for no values, and leaves its input unsorted', () => {
    expect([mean([]), median([]), percentile([], 50)]).toEqual([0, 0, 0]);
    const values = [3, 1, 2];
    median(values);
    percentile(values, 50);
    expect(values).toEqual([3, 1, 2]);
  });
});

describe('correlation', () => {
  it('matches a worked Pearson example', () => {
    expect(pearsonCorrelation([1, 2, 3, 4, 5], [2, 4, 5, 4, 5])).toBeCloseTo(Math.sqrt(0.6), 12);
    expect(pearsonCorrelation([1, 2, 3], [6, 4, 2])).toBeCloseTo(-1, 12);
  });

  it('gives Spearman 1 for any rising curve, where Pearson is lower', () => {
    const x = [1, 2, 3, 4];
    const y = [1, 10, 100, 1000];
    expect(spearmanRankCorrelation(x, y)).toBeCloseTo(1, 12);
    expect(pearsonCorrelation(x, y)).toBeLessThan(0.9);
  });

  it('gives tied values their average rank', () => {
    // Ranks 1, 2.5, 2.5, 4 against 1, 2, 3, 4
    expect(spearmanRankCorrelation([1, 2, 2, 3], [1, 2, 3, 4])).toBeCloseTo(4.5 / Math.sqrt(4.5 * 5), 12);
  });

  it('returns 0 when there is nothing to correlate', () => {
    expect(pearsonCorrelation([1], [1])).toBe(0);
    expect(pearsonCorrelation([5, 5, 5], [1, 2, 3])).toBe(0);
  });
});

describe('fitMultipleLinearRegression', () => {
  it('matches a worked simple regression', () => {
    const { model, predictions, residuals } = fitMultipleLinearRegression([2, 4, 5, 4, 5], { x: [1, 2, 3, 4, 5] });
    expect(model.intercept).toBeCloseTo(2.2, 10);
    expect(model.slopes.x).toBeCloseTo(0.6, 10);
    expect(model.rSquared).toBeCloseTo(0.6, 10);
    expect(model.adjustedRSquared).toBeCloseTo(1 - (0.4 * 4) / 3, 10);
    expect(model.sampleSize).toBe(5);
    expect(predictions[0]).toBeCloseTo(2.8, 10);
    expect(residuals[0]).toBeCloseTo(-0.8, 10);
  });

  it('recovers the coefficients of two predictors', () => {
    const a = [1, 2, 3, 4, 5, 6];
    const b = [2, 1, 4, 3, 7, 5];
    const { model } = fitMultipleLinearRegression(a.map((v, i) => 3 + 2 * v - 5 * b[i]), { a, b });
    expect(model.intercept).toBeCloseTo(3, 8);
    expect(model.slopes.a).toBeCloseTo(2, 8);
    expect(model.slopes.b).toBeCloseTo(-5, 8);
    expect(model.rSquared).toBeCloseTo(1, 10);
  });
});

describe('analyzeYouTubeCatalog', () => {
  it('compares each video with what its age predicts', () => {
    // At every age, one video has half of 1,000 views and one has double, so age predicts 1,000.
    const { byId, ageRegressionModel } = analyze([
      video('low-100', 100, 500),
      video('high-100', 100, 2000),
      video('low-300', 300, 500),
      video('high-300', 300, 2000),
    ]);
    expect(ageRegressionModel.slopes.daysSinceUpload).toBeCloseTo(0, 10);
    for (const days of [100, 300]) {
      expect(byId.get(`low-${days}`)).toMatchObject({ expectedViewsAgeModel: 1000, daysSinceUpload: days });
      expect(byId.get(`low-${days}`)?.ageModelMultiplier).toBeCloseTo(0.5, 8);
      expect(byId.get(`high-${days}`)?.ageModelMultiplier).toBeCloseTo(2, 8);
    }
  });

  it('finds growth with age, and scores a video on the trend as 1', () => {
    // Ten times the views for each 100 days
    const { ageRegressionModel, videos } = analyze([video('a', 100, 10), video('b', 200, 100), video('c', 300, 1000)]);
    expect(ageRegressionModel.slopes.daysSinceUpload).toBeCloseTo(0.01, 10);
    expect(ageRegressionModel.rSquared).toBeCloseTo(1, 10);
    for (const v of videos) expect(v.ageModelMultiplier).toBeCloseTo(1, 8);
  });

  it('computes per-video rates', () => {
    const { videos } = analyze([
      video('a', 100, 2000, { subscribersNet: 10, durationSeconds: 200, averageViewDurationSeconds: 50 }),
      video('no-duration', 100, 2000, { durationSeconds: 0 }),
    ]);
    expect(videos[0]).toMatchObject({ viewsPerDay: 20, subscribersPer1kViews: 5, averagePercentageViewed: 25 });
    expect(videos[1].averagePercentageViewed).toBe(0);
  });

  it('names the weakest part of the funnel for videos that underperform', () => {
    const { byId } = analyze([
      ...[100, 200, 300, 400].map((days) => video(`hit-${days}`, days, 2000)),
      video('low-ctr', 100, 500, { impressionsCtrPct: 5 }),
      video('low-impressions', 200, 500, { impressions: 500 }),
      video('low-retention', 300, 500, { averageViewDurationSeconds: 30 }),
      video('nothing-low', 400, 500),
    ]);
    const label = (id: string) => byId.get(id)?.funnelBottleneck;
    expect(label('hit-100')).toBe('Breakout Hit');
    expect(label('low-ctr')).toBe('Subscriber Fatigue (Low CTR)');
    expect(label('low-impressions')).toBe('AlgorithmCapped (Low Impressions)');
    expect(label('low-retention')).toBe('Retention Drop (Low AVD)');
    expect(label('nothing-low')).toBe('Baseline Performer');
  });

  it('leaves out videos with no views or no readable date, without affecting the rest', () => {
    const good = [video('a', 100, 500), video('b', 100, 2000), video('c', 300, 500), video('d', 300, 2000)];
    const clean = analyze(good);
    const mixed = analyze([
      video('no-views', 50, 0),
      { ...video('no-date', 1, 900), publishDate: '' },
      { ...video('bad-date', 1, 900), publishDate: 'soon' },
      ...good,
    ]);
    expect(mixed.videos).toEqual(clean.videos);
    expect(mixed.ageRegressionModel).toEqual(clean.ageRegressionModel);
  });

  it('handles catalogs too small or too uniform for a trend', () => {
    expect(analyze([]).videos).toEqual([]);
    expect(analyze([video('only', 100, 777)]).videos[0]).toMatchObject({ expectedViewsAgeModel: 777 });
    const sameDay = analyze([video('a', 3650, 100), video('b', 3650, 1000), video('c', 3650, 10000)]);
    expect(sameDay.videos.map((v) => v.expectedViewsAgeModel)).toEqual([1000, 1000, 1000]);
  });

  it('scores repeat artists in order of publication', () => {
    const by = (parsedArtist: string) => ({ parsedArtist });
    const { repeatArtistScorecards, sequentialCoverDecaySummary } = analyze([
      video('third', 100, 10, by('Queen')),
      video('first', 300, 1000, by('Queen')),
      video('second', 200, 100, by('Queen')),
      video('once', 250, 50, by('Muse')),
      video('no-artist', 150, 50),
    ]);

    expect(repeatArtistScorecards).toHaveLength(1);
    const [queen] = repeatArtistScorecards;
    expect(queen).toMatchObject({ artist: 'Queen', coversCount: 3, totalViews: 1110, medianViews: 100, meanViews: 370 });
    expect(queen.decaySlopeLogViewsPerCover).toBeCloseTo(-1, 10);
    expect(queen.chronologicalCovers.map((c) => [c.coverNumber, c.songTitle])).toEqual([
      [1, 'first'],
      [2, 'second'],
      [3, 'third'],
    ]);

    // Artists with one cover do not count toward the decay curve
    expect(sequentialCoverDecaySummary.map((b) => [b.appearanceBucket, b.videoCount, b.medianViews])).toEqual([
      ['Cover #1', 1, 1000],
      ['Cover #2', 1, 100],
      ['Cover #3', 1, 10],
      ['Cover #4', 0, 0],
      ['Cover #5+', 0, 0],
    ]);
  });

  it('averages multipliers geometrically and counts wins', () => {
    const { repeatArtistScorecards } = analyze([
      video('a', 100, 500, { parsedArtist: 'Queen' }),
      video('b', 100, 2000, { parsedArtist: 'Muse' }),
      video('c', 300, 500, { parsedArtist: 'Muse' }),
      video('d', 300, 2000, { parsedArtist: 'Queen' }),
    ]);
    for (const card of repeatArtistScorecards) {
      // Half and double cancel out: the geometric mean is 1, the arithmetic mean would be 1.25
      expect(card.geometricMeanAgeMultiplier).toBeCloseTo(1, 8);
      expect(card.modelWinRatePct).toBe(50);
    }
  });

  it('adds the combined model only when every video has external popularity', () => {
    const external = [
      [100, 1e6, 1e7],
      [200, 1e8, 1e6],
      [300, 1e7, 1e9],
      [400, 1e9, 1e8],
      [500, 1e6, 1e8],
      [600, 1e8, 1e9],
    ];
    const videos = external.map(([days, mv, spotify], i) =>
      video(`v${i}`, days, Math.round(mv ** 0.5 * spotify ** 0.25), {
        externalOriginalMvViews: mv,
        externalSpotifyStreams: spotify,
      })
    );
    const { combinedRegressionModel, videos: scored } = analyze(videos);
    expect(combinedRegressionModel?.slopes.log10ExternalMvViews).toBeCloseTo(0.5, 3);
    expect(combinedRegressionModel?.slopes.log10ExternalSpotify).toBeCloseTo(0.25, 3);
    for (const v of scored) expect(v.combinedModelMultiplier).toBeCloseTo(1, 2);

    const oneMissing = [...videos.slice(1), { ...videos[0], externalSpotifyStreams: undefined }];
    expect(analyze(oneMissing).combinedRegressionModel).toBeUndefined();
  });

  it('gives finite results for the whole sample catalog and does not change it', () => {
    const before = structuredClone(SAMPLE_COVER_VIDEOS);
    const { videos } = analyzeYouTubeCatalog(SAMPLE_COVER_VIDEOS, new Date('2026-01-01'));
    expect(videos).toHaveLength(SAMPLE_COVER_VIDEOS.length);
    for (const v of videos) expect(v.ageModelMultiplier, v.videoId).toBeGreaterThan(0);
    expect(SAMPLE_COVER_VIDEOS).toEqual(before);
  });
});
