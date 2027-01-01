// Build-time stub swapped in for demo/community editions (vite.config
// fv-edition-stub): pro-only pages never enter those bundles. The
// named exports mirror the real modules so imports still resolve;
// the components are unreachable behind __FV_EDITION__ gates.
const Stub = () => null;
export default Stub;
export const AdminPage = Stub;
export const BillingPage = Stub;
export const TicketsPage = Stub;
export const TicketConsole = Stub;
export const TicketStatusBadge = Stub;
export const CodesPanel = Stub;
export const AuditPanel = Stub;
export const SharePage = Stub;
export const ShareModal = Stub;
export const ShareEntryGate = Stub;
export const TICKET_STATUS: Record<string, unknown> = {};
export async function compressTicketImage(): Promise<never> {
  throw new Error('pro only');
}
