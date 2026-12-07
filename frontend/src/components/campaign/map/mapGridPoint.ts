/** Convert a pointer to grid coordinates, including any space around a fitted SVG map. */
export function mapGridPoint(svg: SVGSVGElement, clientX: number, clientY: number, width: number, height: number) {
  const matrix = svg.getScreenCTM();
  if (!matrix) return null;
  const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
  if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) return null;
  return { x: point.x, y: point.y };
}
