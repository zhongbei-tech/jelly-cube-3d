// U, D, F, B, R, L. One consistent set of colors for play and teaching.
export const FACE_COLORS = ['#FFF4E4', '#FFCF0D', '#12C992', '#1994ED', '#FF305F', '#FF8219'] as const;

export function hexToRgbNormalized(hex: string): [number, number, number] {
    const clean = hex.replace('#', '');
    const n = parseInt(clean, 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
