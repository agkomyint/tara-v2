// A small behavior model: logistic regression on the keystroke feature vector.
//
// Pure TypeScript, no dependencies. The trained artifact is ~25 weights plus
// a per-feature scaler — small enough to ship to the browser and score a
// session in microseconds. P(output) = P(human).

import { FEATURE_NAMES } from "./features";

export type Scaler = { mean: number[]; sd: number[] };

export type LogisticModel = {
  weights: number[];
  bias: number;
  scaler: Scaler;
  features: string[];
  trainedAt: string;
  trainAccuracy: number;
};

export type EvalResult = {
  accuracy: number;
  tp: number;
  tn: number;
  fp: number;
  fn: number;
};

/** Deterministic RNG so training and tests are reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sigmoid(z: number): number {
  if (z >= 0) return 1 / (1 + Math.exp(-z));
  const e = Math.exp(z);
  return e / (1 + e);
}

export function fitScaler(X: number[][]): Scaler {
  const d = X[0]?.length ?? 0;
  const mean: number[] = [];
  const sd: number[] = [];
  for (let j = 0; j < d; j++) {
    const col = X.map((row) => row[j]);
    const m = col.reduce((a, b) => a + b, 0) / Math.max(1, col.length);
    const v = col.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, col.length);
    mean.push(m);
    sd.push(Math.sqrt(v) < 1e-9 ? 1 : Math.sqrt(v));
  }
  return { mean, sd };
}

function scaleRow(x: number[], scaler: Scaler): number[] {
  return x.map((v, j) => (v - scaler.mean[j]) / scaler.sd[j]);
}

export function trainLogReg(
  X: number[][],
  y: number[],
  opts?: { lr?: number; iters?: number; l2?: number; seed?: number },
): { weights: number[]; bias: number } {
  const lr = opts?.lr ?? 0.5;
  const iters = opts?.iters ?? 1000;
  const l2 = opts?.l2 ?? 0.01;
  const rng = mulberry32(opts?.seed ?? 11);
  const d = X[0]?.length ?? 0;
  const weights = Array.from({ length: d }, () => (rng() - 0.5) * 0.01);
  let bias = 0;
  const n = X.length;
  for (let it = 0; it < iters; it++) {
    const grad = new Array<number>(d).fill(0);
    let gradBias = 0;
    for (let i = 0; i < n; i++) {
      let z = bias;
      for (let j = 0; j < d; j++) z += weights[j] * X[i][j];
      const err = sigmoid(z) - y[i];
      gradBias += err;
      for (let j = 0; j < d; j++) grad[j] += err * X[i][j];
    }
    for (let j = 0; j < d; j++) {
      weights[j] -= lr * (grad[j] / Math.max(1, n) + l2 * weights[j]);
    }
    bias -= lr * (gradBias / Math.max(1, n));
  }
  return { weights, bias };
}

export function fitModel(X: number[][], y: number[], seed = 11): LogisticModel {
  const scaler = fitScaler(X);
  const Xs = X.map((row) => scaleRow(row, scaler));
  const { weights, bias } = trainLogReg(Xs, y, { seed });
  const model: LogisticModel = {
    weights,
    bias,
    scaler,
    features: [...FEATURE_NAMES],
    trainedAt: new Date().toISOString(),
    trainAccuracy: 0,
  };
  model.trainAccuracy = evaluate(model, X, y).accuracy;
  return model;
}

export function predictProba(model: LogisticModel, x: number[]): number {
  const z = scaleRow(x, model.scaler);
  let sum = model.bias;
  for (let j = 0; j < model.weights.length; j++) sum += model.weights[j] * z[j];
  return sigmoid(sum);
}

export function evaluate(model: LogisticModel, X: number[][], y: number[]): EvalResult {
  let tp = 0;
  let tn = 0;
  let fp = 0;
  let fn = 0;
  for (let i = 0; i < X.length; i++) {
    const pred = predictProba(model, X[i]) >= 0.5 ? 1 : 0;
    if (pred === 1 && y[i] === 1) tp++;
    else if (pred === 0 && y[i] === 0) tn++;
    else if (pred === 1) fp++;
    else fn++;
  }
  const total = Math.max(1, X.length);
  return { accuracy: (tp + tn) / total, tp, tn, fp, fn };
}

/** Per-feature contribution to one prediction (weight × scaled value). */
export function contributions(model: LogisticModel, x: number[]): { name: string; value: number }[] {
  const z = scaleRow(x, model.scaler);
  return model.features
    .map((name, j) => ({ name, value: model.weights[j] * z[j] }))
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
}

export function stratifiedSplit<T>(items: T[], y: number[], testFrac: number, seed: number): { train: T[]; test: T[] } {
  const rng = mulberry32(seed);
  const byClass = new Map<number, T[]>();
  items.forEach((item, i) => {
    const group = byClass.get(y[i]) ?? [];
    group.push(item);
    byClass.set(y[i], group);
  });
  const train: T[] = [];
  const test: T[] = [];
  for (const group of byClass.values()) {
    const shuffled = [...group];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const k = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[k]] = [shuffled[k], shuffled[i]];
    }
    const nTest = Math.max(1, Math.round(shuffled.length * testFrac));
    test.push(...shuffled.slice(0, nTest));
    train.push(...shuffled.slice(nTest));
  }
  return { train, test };
}
