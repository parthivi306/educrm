/** Local development runs on localhost and student.localhost. Nothing else counts as local. */
export function isLocal(url: URL): boolean {
  return url.hostname === 'localhost' || url.hostname.endsWith('.localhost');
}
