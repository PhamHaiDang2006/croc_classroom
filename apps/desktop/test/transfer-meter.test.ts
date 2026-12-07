import { describe, expect, it } from 'vitest';
import { TransferMeter } from '../src/main/transfer-meter.js';

function clock(start = 0) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

describe('TransferMeter', () => {
  it('measures from the start of the croc run when progress arrives in a burst', () => {
    // Seen with croc 10.7.0: almost everything is reported at once, then the rest 5 ms later.
    const c = clock();
    const meter = new TransferMeter(c.now);
    c.advance(1285);
    expect(meter.sample(3_000_000)).toBeCloseTo(3_000_000 / 1.285, 0);
    c.advance(5);
    expect(meter.sample(3_000_353)).toBeCloseTo(3_000_353 / 1.29, 0);
  });

  it('reports nothing while the measured span is too short to mean anything', () => {
    const c = clock();
    const meter = new TransferMeter(c.now);
    c.advance(100);
    expect(meter.sample(1000)).toBeUndefined();
    c.advance(150);
    expect(meter.sample(5000)).toBe(20_000);
  });

  it('measures the current speed over a sliding window, not the whole transfer', () => {
    const c = clock();
    const meter = new TransferMeter(c.now);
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
    c.advance(10_000);
    expect(meter.sample(50_000)).toBe(5000);
  });

  it('never reports a negative speed', () => {
    const c = clock();
    const meter = new TransferMeter(c.now);
    c.advance(1000);
    meter.sample(5000);
    c.advance(4000);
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

  it('measures a resumed transfer from the partial it continues, not as a burst of speed', () => {
    const c = clock();
    const meter = new TransferMeter(c.now);
    c.advance(1000); // handshake and croc checking the partial file
    meter.rebase(6_000_000);
    c.advance(1000);
    // Without the rebase this would read 7 MB/s; only 1 MB actually crossed the network.
    expect(meter.sample(7_000_000)).toBe(1_000_000);
    c.advance(1000);
    meter.sample(8_000_000);
    expect(meter.finish(8_000_000)).toEqual({ bytes: 2_000_000, durationMs: 3000, averageBytesPerSecond: 2_000_000 / 3 });
  });

  it('reports a positive duration even when the transfer is instantaneous', () => {
    const c = clock();
    const meter = new TransferMeter(c.now);
    expect(meter.finish(10)).toEqual({ bytes: 10, durationMs: 1, averageBytesPerSecond: 10_000 });
  });
});
