import test from 'node:test';
import assert from 'node:assert/strict';
import { findActiveCueText, parseSubtitles, sanitizeCueText, srtToVtt } from './subtitles';

const SAMPLE_SRT = `\uFEFF1
00:00:01,000 --> 00:00:04,500
<i>Kamusta</i> mga kaibigan!

2
00:00:06,200 --> 00:00:09,000
{\\an8}Ready na ba kayo?
Manood na tayo.
`;

test('srtToVtt converts commas to dots and prepends WEBVTT', () => {
  const vtt = srtToVtt(SAMPLE_SRT);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:00:01.000 --> 00:00:04.500'));
  assert.ok(vtt.includes('00:00:06.200 --> 00:00:09.000'));
});

test('sanitizeCueText removes HTML and ASS tags safely', () => {
  assert.equal(sanitizeCueText('{\\an8}<b>Hello</b><br/>World'), 'Hello\nWorld');
});

test('parseSubtitles parses SRT cues and findActiveCueText respects offset', () => {
  const cues = parseSubtitles(SAMPLE_SRT);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'Kamusta mga kaibigan!');
  assert.equal(cues[1].text, 'Ready na ba kayo?\nManood na tayo.');

  assert.equal(findActiveCueText(cues, 0.5), '');
  assert.equal(findActiveCueText(cues, 2.0), 'Kamusta mga kaibigan!');
  assert.equal(findActiveCueText(cues, 5.0), '');
  assert.equal(findActiveCueText(cues, 7.0), 'Ready na ba kayo?\nManood na tayo.');
  // Positive offset delays subtitle by 2s (shows 2.0 cue when video is at 4.0)
  assert.equal(findActiveCueText(cues, 5.5, 2.0), 'Kamusta mga kaibigan!');
});

test('parseSubtitles handles consecutive cues without blank separator lines and short ms', () => {
  const tightSrt = `1
00:00:01,5  -->  00:00:03,25
First line
2
00:00:03,300 --> 00:00:05,000
Second line`;
  const cues = parseSubtitles(tightSrt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].start, 1.5);
  assert.equal(cues[0].end, 3.25);
  assert.equal(cues[0].text, 'First line');
  assert.equal(cues[1].start, 3.3);
  assert.equal(cues[1].text, 'Second line');
});

