CREATE TABLE audit_logs (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 action TEXT NOT NULL,
 ip_address TEXT,
 user_agent TEXT,
 created_at INTEGER NOT NULL);
CREATE INDEX idx_audit_logs_user_created ON audit_logs(user_id, created_at);
CREATE INDEX idx_audit_logs_created ON audit_logs(created_at);
