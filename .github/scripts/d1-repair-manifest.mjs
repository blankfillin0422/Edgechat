export const D1_REPAIRS = [
  {
    id: "2026-08-16-legacy-channel-reads",
    file: "worker/repairs/2026-08-16-legacy-channel-reads.sql",
    whenArtifacts: ["table:channel_reads"],
  },
  {
    id: "2026-12-29-remove-general-triggers",
    file: "worker/repairs/2026-12-29-remove-general-triggers.sql",
    whenArtifacts: [
      "trigger:add_new_user_to_general",
      "trigger:prevent_general_member_removal",
      "trigger:protect_general_channel",
    ],
  },
];
