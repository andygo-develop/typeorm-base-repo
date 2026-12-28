export const uniqParamCounter = { current: 0 };

export function mergeDeep(...objects: any[]) {
  const isObject = (obj: any) => obj && typeof obj === 'object';

  return objects.reduce((prev: any, obj = {}) => {
    Object.keys(obj).forEach((key) => {
      const pVal = prev[key];
      const oVal = obj[key];

      if (Array.isArray(pVal) && Array.isArray(oVal)) {
        prev[key] = pVal.concat(...oVal);
      } else if (isObject(pVal) && isObject(oVal)) {
        prev[key] = mergeDeep(pVal, oVal);
      } else {
        prev[key] = oVal;
      }
    });

    return prev;
  }, {});
}

export function mergeDeepObjectsOnly(...objects: any[]) {
  const isObject = (obj: any) => obj && typeof obj === 'object';

  return objects.reduce((prev: any, obj = {}) => {
    Object.keys(obj).forEach((key) => {
      const pVal = prev[key];
      const oVal = obj[key];

      if (oVal === null) {
        delete prev[key];
      } else if (
        Array.isArray(oVal)
        || oVal instanceof Date
      ) {
        prev[key] = oVal;
      } else if (isObject(pVal) && isObject(oVal)) {
        prev[key] = mergeDeepObjectsOnly(pVal, oVal);
      } else {
        prev[key] = oVal;
      }
    });

    return prev;
  }, {});
}

const DATE_KEY = '__typeormBaseRepoDate';

/** JSON.stringify() that marks dates, so that parseWithDates() can restore them. */
export function stringifyWithDates(value: any): string {
  // Date has a toJSON(), so `item` is already a string here; the original is on `this`.
  return JSON.stringify(value, function replacer(key, item) {
    const original = this[key];

    return original instanceof Date && item !== null ? { [DATE_KEY]: item } : item;
  });
}

export function parseWithDates(json: string): any {
  return JSON.parse(json, (_, item) => (typeof item?.[DATE_KEY] === 'string' ? new Date(item[DATE_KEY]) : item));
}
