/**
 * Balance. Each sword's damage is scaled by a factor found by playing the roster against
 * itself (scripts/balance.ts) until every sword wins about half its fights. Generated;
 * rerun the script after changing how any sword plays.
 */
export const TUNE: Record<string, number> = {
  "emberline": 1.288,
  "quickwater": 1.401,
  "longmercy": 1.347,
  "kindly-wren": 1.590,
  "bellhammer": 1.448,
  "old-patience": 1.357,
  "barracuda": 1.329,
  "lumba": 1.464,
  "scotchbonnet": 1.217,
  "hummingbird": 1.734,
  "dragonfly": 1.267,
  "lighthouse": 1.479,
  "candlewick": 1.253,
  "toadstool": 1.206,
  "snowglobe": 1.216,
  "skillet": 1.407,
  "peacock": 0.868,
  "porcupine": 1.208,
  "harpoon": 1.266,
  "whirligig": 1.660,
  "buzzsaw": 1.381,
};
