-- With EMAIL_TRANSPORT=graph_admin, system mail is sent from an admin's own
-- mailbox (GRAPH_API_DELEGATED) and the sending admin is only known once the
-- message goes out. The "delegated mail names its sender" rule is therefore
-- checked when a row becomes SENT rather than when it is inserted. Rows that
-- are already SENT are not re-checked, so ON DELETE SET NULL on the sender
-- still keeps the audit row.
CREATE OR REPLACE FUNCTION "enforce_email_log_delegated_sender"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."providerUsed" = 'GRAPH_API_DELEGATED'
     AND NEW."deliveryStatus" = 'SENT'
     AND NEW."senderUserId" IS NULL
     AND (TG_OP = 'INSERT' OR OLD."deliveryStatus" IS DISTINCT FROM 'SENT') THEN
    RAISE EXCEPTION 'Delegated Graph mail must name the user whose mailbox sent it'
      USING ERRCODE = 'check_violation',
            CONSTRAINT = 'EmailNotificationLog_delegated_sender_check';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER "EmailNotificationLog_delegated_sender_trg" ON "EmailNotificationLog";

CREATE TRIGGER "EmailNotificationLog_delegated_sender_trg"
  BEFORE INSERT OR UPDATE OF "deliveryStatus", "providerUsed", "senderUserId"
  ON "EmailNotificationLog"
  FOR EACH ROW EXECUTE FUNCTION "enforce_email_log_delegated_sender"();
