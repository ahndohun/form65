export async function responseBlobWithin(response, maxBytes) {
  const contentLength = Number(response.headers.get("content-length"));
  if (contentLength > maxBytes) {
    await response.body?.cancel();
    throw new Error("image exceeds prime byte limit");
  }

  if (!response.body) {
    const blob = await response.blob();
    if (blob.size > maxBytes) throw new Error("image exceeds prime byte limit");
    return blob;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      throw new Error("image exceeds prime byte limit");
    }
    chunks.push(value);
  }
  return new Blob(chunks, { type: response.headers.get("content-type") || "" });
}
