-- The action this step just ended, when who asked for it wants an e-mail.
SELECT id FROM bulk_actions WHERE id = :id AND notifies AND status = 'COMPLETED' AND completed_at = now()
