import { describe, expect, it } from 'vitest';
import { TransferMeter } from '../src/main/transfer-meter.js';

function clock(start = 0) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

describe('TransferMeter', () => {
  it('needs two progress samples before reporting the current speed', () => {
    const c = clock();
    const meter = new TransferMeter(c.now);
    c.advance(500);
    expect(meter.sample(1000)).toBeUndefined();
    c.advance(1000);
    expect(meter.sample(3000)).toBe(2000);
  });

  it('measures the current speed over a sliding window, not the whole transfer', () => {
    const c = clock();
    const meter = new TransferMeter(c.now);
    meter.sample(0);
    // A slow first phase…
    for (let i = 0; i < 10; i++) {
      c.advance(1000);
      meter.sample((i + 1) * 100);
    }
    // …then a fast one: the reading follows the recent rate.
    let speed: number | undefined;
    for (let i = 0; i < 4; i++) {
      c.advance(1000);
      speed = meter.sample(1000 + (i + 1) * 10_000);
    }
    expect(speed).toBe(10_000);
  });

  it('keeps a sample before the window when progress is sparse', () => {
    const c = clock();
    const meter = new TransferMeter(c.now);
    meter.sample(0);
    c.advance(10_000);
    expect(meter.sample(50_000)).toBe(5000);
  });

  it('never reports a negative speed', () => {
    const c = clock();
    const meter = new TransferMeter(c.now);
    meter.sample(5000);
    c.advance(1000);
    expect(meter.sample(4000)).toBe(0);
  });

  it('averages the bytes over the whole croc run, including the handshake', () => {
    const c = clock(100);
    const meter = new TransferMeter(c.now);
    c.advance(1500); // handshake, no progress yet
    meter.sample(4000);
    c.advance(500);
    expect(meter.finish(8000)).toEqual({ bytes: 8000, durationMs: 2000, averageBytesPerSecond: 4000 });
  });

  it('reports a positive duration even when the transfer is instantaneous', () => {
    const c = clock();
    const meter = new TransferMeter(c.now);
    expect(meter.finish(10)).toEqual({ bytes: 10, durationMs: 1, averageBytesPerSecond: 10_000 });
  });
});
