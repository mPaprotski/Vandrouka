export function cardLayout(width: number, height: number) {
  const horizontal = width >= 480 && height < 460;
  const condensed = horizontal && height < 280;
  const compact = height < 440 || width < 350;
  return { horizontal, condensed, compact, padding: condensed ? 8 : compact ? 12 : 16, gap: condensed ? 6 : compact ? 8 : 12, titleSize: condensed ? 18 : 20, bodySize: condensed ? 11 : compact ? 12 : 13, lineHeight: condensed ? 15 : compact ? 17 : 19 };
}
