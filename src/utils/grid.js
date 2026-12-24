/**
 * Шаг сетки холста: к нему снапятся и точки под ячейками, и габарит с портами
 * масштабированного символа (svgInjector.scaledSize). Paper создаётся с ним
 * (canvasPaper), жесты берут `paper.options.gridSize` и падают сюда же.
 */
export const CANVAS_GRID = 5

/** Снап координаты к ближайшему узлу сетки: `snapToGrid(53, 10)` → 50. */
export function snapToGrid(value, gridSize) {
  return Math.round(value / gridSize) * gridSize
}
