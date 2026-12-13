/**
 * The fight's two typefaces, and nothing else decides type.
 *
 * Display: Dela Gothic One. A heavy, slightly irregular poster face, the kind painted on
 * a festival banner; it carries sword names, the names of arts and the shouted
 * call-outs. It has one weight and is never slanted or emboldened.
 *
 * Text: M PLUS Rounded 1c. Rounded like the blocky fighters themselves; it carries
 * everything read rather than shouted: numbers, bar labels, sword names, descriptions.
 */
export const DISPLAY = '"Dela Gothic One", "Arial Black", Impact, sans-serif';
export const TEXT = '"M PLUS Rounded 1c", "Trebuchet MS", "Segoe UI", sans-serif';

export const display = (px: number): string => `400 ${px}px ${DISPLAY}`;
export const text = (px: number, weight: 500 | 700 | 800 | 900 = 700): string => `${weight} ${px}px ${TEXT}`;

/**
 * Canvas text falls back silently if a face has not arrived yet, so ask for every face
 * and weight used, and resolve when they are in (or when it is clear they are not coming).
 */
export function loadType(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
  const faces = [display(40), text(24, 500), text(24, 700), text(24, 800), text(24, 900)];
  return Promise.all(faces.map((f) => document.fonts.load(f))).then(
    () => undefined,
    () => undefined,
  );
}
