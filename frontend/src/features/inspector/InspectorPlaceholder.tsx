import { Stack, Typography } from "@mui/material";

/** Right panel placeholder: beat, status, Bible tags and the Reviewer report arrive in M4b/M4c. */
export function InspectorPlaceholder() {
  return (
    <Stack sx={{ p: 2 }} spacing={1}>
      <Typography variant="subtitle2" component="h2">
        Inspector
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Beat, stato della scena, schede della Story Bible e report del Revisore appariranno qui.
      </Typography>
    </Stack>
  );
}
