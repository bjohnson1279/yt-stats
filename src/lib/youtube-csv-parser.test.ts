import { describe, expect, it } from 'vitest';
import { SAMPLE_COVER_VIDEOS } from './sample-cover-band-data';
import {
  extractSongAndArtistFromTitle,
  parseCleanNumber,
  parseDurationToSeconds,
  parseYouTubeStudioCsv,
} from './youtube-csv-parser';

describe('parseDurationToSeconds', () => {
  it.each([
    ['04:12', 252],
    ['0:45', 45],
    ['01:05:30', 3930],
    ['PT4M12S', 252],
    ['PT1H5M30S', 3930],
    ['PT45S', 45],
    ['PT2H', 7200],
    ['252', 252],
    ['251.6', 252],
    [' 4:12 ', 252],
    [252, 252],
  ])('reads %j as %d seconds', (input, seconds) => {
    expect(parseDurationToSeconds(input)).toBe(seconds);
  });

  it.each([undefined, null, '', '  ', '-', 'n/a', Number.NaN])('reads %j as 0', (input) => {
    expect(parseDurationToSeconds(input)).toBe(0);
  });
});

describe('parseCleanNumber', () => {
  it.each([
    ['1,234,567', 1234567],
    ['5.25%', 5.25],
    [' 42 ', 42],
    ['-15', -15],
    [7.5, 7.5],
  ])('reads %j as %d', (input, value) => {
    expect(parseCleanNumber(input)).toBe(value);
  });

  it.each([undefined, null, '', '-', 'n/a', Number.NaN])('reads %j as 0', (input) => {
    expect(parseCleanNumber(input)).toBe(0);
  });
});

describe('extractSongAndArtistFromTitle', () => {
  it.each(SAMPLE_COVER_VIDEOS.map((v) => [v.videoTitle, v.parsedArtist, v.parsedSongTitle]))(
    'reads the sample title %j',
    (title, parsedArtist, parsedSongTitle) => {
      expect(extractSongAndArtistFromTitle(title as string)).toEqual({ parsedArtist, parsedSongTitle });
    }
  );

  it.each([
    ['"Sweet Child O\' Mine" - Guns N\' Roses (Cover by First to Eleven)', "Guns N' Roses", "Sweet Child O' Mine"],
    ['"Crazy In Love" - Jay-Z (Cover)', 'Jay-Z', 'Crazy In Love'],
    ['Paramore - "Misery Business" (Cover)', 'Paramore', 'Misery Business'],
    ['Paramore - "Misery Business" | Cover by Some Band', 'Paramore', 'Misery Business'],
    ['Jay-Z - "99 Problems" (Cover)', 'Jay-Z', '99 Problems'],
    ['Bad Guy (Billie Eilish Cover)', 'Billie Eilish', 'Bad Guy'],
    ['Queen – Bohemian Rhapsody (Cover)', 'Queen', 'Bohemian Rhapsody'],
    ['AC/DC - Thunderstruck (Metal Cover)', 'AC/DC', 'Thunderstruck'],
    ['Queen - Bohemian Rhapsody (Cover) | Some Band', 'Queen', 'Bohemian Rhapsody'],
    ['Queen - Bohemian Rhapsody (Cover) [Official Video]', 'Queen', 'Bohemian Rhapsody'],
  ])('reads %j', (title, parsedArtist, parsedSongTitle) => {
    expect(extractSongAndArtistFromTitle(title)).toEqual({ parsedArtist, parsedSongTitle });
  });

  it.each(['', 'Our new studio tour', 'Bad Guy (Cover)', 'Bad Guy (Punk Rock Cover)'])(
    'finds no artist in %j',
    (title) => {
      expect(extractSongAndArtistFromTitle(title)).toEqual({});
    }
  );
});

describe('parseYouTubeStudioCsv', () => {
  const STUDIO_HEADER =
    'Content,Video title,Video publish time,Duration,Views,Watch time (hours),Subscribers,Average view duration,Impressions,Impressions click-through rate (%)';

  it('reads a YouTube Studio export and skips its Total row', () => {
    const result = parseYouTubeStudioCsv(
      [
        STUDIO_HEADER,
        'Total,,,,"1,234,999",500,20,0:02:31,99999,6.1',
        'abc123,Queen - Bohemian Rhapsody (Epic Rock Cover),"Jan 5, 2024",355,"1,234,567",4321.5,-12,0:02:31,"9,876,543",5.25',
      ].join('\n')
    );

    expect(result).toMatchObject({ totalRowsProcessed: 2, skippedSummaryRows: 1, errors: [] });
    expect(result.videos).toEqual([
      {
        videoId: 'abc123',
        videoTitle: 'Queen - Bohemian Rhapsody (Epic Rock Cover)',
        publishDate: 'Jan 5, 2024',
        durationSeconds: 355,
        views: 1234567,
        watchTimeHours: 4321.5,
        subscribersNet: -12,
        averageViewDurationSeconds: 151,
        impressions: 9876543,
        impressionsCtrPct: 5.25,
        parsedArtist: 'Queen',
        parsedSongTitle: 'Bohemian Rhapsody',
      },
    ]);
  });

  it('reads the columns that harvest_channel.py writes', () => {
    const { videos } = parseYouTubeStudioCsv(
      [
        'Video_ID,Content,Video_Title,Publish_Date,Duration_Seconds,Duration_Formatted,Views,Likes,Comments,YouTube_URL,Song_Title,Artist',
        'abc,abc,Decode live,2020-01-02,252,4:12,1000,10,2,https://www.youtube.com/watch?v=abc,Decode,Paramore',
      ].join('\n')
    );

    expect(videos).toMatchObject([
      {
        videoId: 'abc',
        videoTitle: 'Decode live',
        publishDate: '2020-01-02',
        durationSeconds: 252,
        views: 1000,
        parsedSongTitle: 'Decode',
        parsedArtist: 'Paramore',
      },
    ]);
  });

  it('accepts a byte order mark, as Excel writes', () => {
    const { videos } = parseYouTubeStudioCsv(`\ufeff${STUDIO_HEADER}\nabc,A title,2024-01-05,60,10,1,0,30,100,5`);
    expect(videos[0]).toMatchObject({ videoId: 'abc', videoTitle: 'A title' });
  });

  it('keeps videos without a readable date, and does not invent one', () => {
    const noDate = parseYouTubeStudioCsv('Content,Video title,Video publish time,Views\na,A,,5\nb,B,soon,6\nc,C,2024-01-05,7');
    expect(noDate.videos.map((v) => v.publishDate)).toEqual(['', 'soon', '2024-01-05']);

    const noColumn = parseYouTubeStudioCsv('Content,Video title,Views\na,A,5');
    expect(noColumn.videos[0].publishDate).toBe('');
  });

  it('prefers explicit metadata columns over what the title suggests', () => {
    const { videos } = parseYouTubeStudioCsv(
      'Content,Video title,Video publish time,Views,Artist,Song title,Genre,Subject,Series,Format,Category\n' +
        'a,Queen - Bohemian Rhapsody (Cover),2024-01-05,5,Muse,Starlight,Rock,Bands,Season 1,Review,Music'
    );
    expect(videos[0]).toMatchObject({
      parsedArtist: 'Muse',
      parsedSongTitle: 'Starlight',
      macroGenre: 'Rock',
      topic: 'Bands',
      franchise: 'Season 1',
      contentFormat: 'Review',
      contentCategory: 'Music',
    });
  });

  it('guesses an artist only for titles that say "cover"', () => {
    const { videos } = parseYouTubeStudioCsv('Content,Video title,Video publish time,Views\na,Alien - a review,2024-01-05,5');
    expect(videos[0].parsedArtist).toBeUndefined();
  });

  it('reports malformed rows, and returns nothing for an empty file', () => {
    expect(parseYouTubeStudioCsv('Content,Views\na,1,2').errors).toHaveLength(1);
    expect(parseYouTubeStudioCsv('').videos).toEqual([]);
  });
});
