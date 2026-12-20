// Paint histories live on each map set and transforms on each model. Removals
// span the scene. Only order entries within this session, never in saved files.
const order = new WeakMap<object, number>();
let serial = 0;

export function recordEdit<T extends object>(entry: T): T {
  order.set(entry, ++serial);
  return entry;
}

export function editOrder(entry: object | undefined) {
  return entry ? order.get(entry) ?? 0 : 0;
}
