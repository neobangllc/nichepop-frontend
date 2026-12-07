/**
 * What "copy diagnostics" may carry (#190): the reader pastes it to support, so nothing that signs
 * someone in or names them goes with it. The page is its path only: a sign-in return carries a
 * one-time code in its query (`/login?code=…`), and a payment return its session.
 */
export const diagnosticsPage = (pathname: string) => pathname || '/'

const SECRET_PARAM = /\b(code|token|access_token|refresh_token|id_token|state|session_id|session|key|api_key|secret|password|signature|sig)=([^&\s"']+)/gi

/**
 * The text as it may leave the page: URLs without their query, secrets in `name=value` pairs and
 * bearer tokens masked, e-mail addresses reduced to their domain. Request IDs, codes and statuses stay.
 */
export function scrubDiagnostics(text: string): string {
  return text
    .replace(/\b(https?:\/\/[^\s?#"']+)[?#][^\s"']*/gi, '$1')
    .replace(SECRET_PARAM, '$1=…')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, 'Bearer …')
    .replace(/\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g, '…@$1')
}
