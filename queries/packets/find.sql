-- The file a pointer names, or why the caller may not have it.
SELECT key, storage_path AS "storagePath", status, problem FROM find_packet(:environmentId, :pointer)
