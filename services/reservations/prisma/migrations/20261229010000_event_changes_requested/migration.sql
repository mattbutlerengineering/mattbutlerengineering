-- A guest who asks for changes to a Big Table proposal keeps the request open (#14545).
ALTER TYPE "EventRequestStatus" ADD VALUE IF NOT EXISTS 'CHANGES_REQUESTED' AFTER 'PROPOSED';
ALTER TYPE "EventProposalStatus" ADD VALUE IF NOT EXISTS 'CHANGES_REQUESTED' AFTER 'SENT';
