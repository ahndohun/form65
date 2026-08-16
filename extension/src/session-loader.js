export function createRetryableLoader(factory) {
  let value = null;
  let loading = null;

  return async function load() {
    if (value) return value;
    if (loading) return loading;
    const attempt = Promise.resolve().then(factory);
    loading = attempt;
    try {
      value = await attempt;
      return value;
    } finally {
      if (loading === attempt) loading = null;
    }
  };
}
