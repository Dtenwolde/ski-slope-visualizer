// Shapes out of DuckDB as well-known binary, the form a GEOMETRY has inside it, into
// GeoJSON for the map. DuckDB gives it without its spatial extension (ST_AsWKB is its
// own), so a first picture does not wait for that; and no text is written and read back,
// which ST_AsGeoJSON and JSON.parse would do.
const KINDS = [null, 'Point', 'LineString', 'Polygon', 'MultiPoint', 'MultiLineString', 'MultiPolygon', 'GeometryCollection'];

/** The GeoJSON geometry that `bytes` (a Uint8Array) says. Heights are kept, measures dropped. */
export function fromWkb(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  function read() {
    const little = view.getUint8(at) === 1;
    let code = view.getUint32(at + 1, little);
    at += 5;
    // Two ways to say that a point has more than x and y: 1000 for a height and 2000 for
    // a measure added to the kind (ISO), or two bits at the top of it (PostGIS), where a
    // third bit says that the number of a coordinate system follows.
    let height = Boolean(code & 0x80000000), measure = Boolean(code & 0x40000000);
    if (code & 0x20000000) at += 4;
    code &= 0x1fffffff;
    const more = Math.floor(code / 1000);
    height ||= more === 1 || more === 3;
    measure ||= more === 2 || more === 3;
    const kind = KINDS[code % 1000];
    if (!kind) throw new Error(`a shape of a kind this page does not know: ${code}`);

    const count = () => { at += 4; return view.getUint32(at - 4, little); };
    const number = () => { at += 8; return view.getFloat64(at - 8, little); };
    const point = () => {
      const position = height ? [number(), number(), number()] : [number(), number()];
      if (measure) at += 8;
      return position;
    };
    const list = (item) => { const items = new Array(count()); for (let i = 0; i < items.length; i++) items[i] = item(); return items; };
    const points = () => list(point);
    switch (kind) {
      case 'Point': return { type: kind, coordinates: point() };
      case 'LineString': return { type: kind, coordinates: points() };
      case 'Polygon': return { type: kind, coordinates: list(points) };
      case 'GeometryCollection': return { type: kind, geometries: list(read) };
      default: return { type: kind, coordinates: list(() => read().coordinates) };   // each part is a shape of its own
    }
  }
  return read();
}
