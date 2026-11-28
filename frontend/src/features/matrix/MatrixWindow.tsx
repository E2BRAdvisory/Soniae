import { Box, Typography } from "@mui/material";

/** Placeholder of the Model Matrix window (M4d): providers, roles and token usage. */
export function MatrixWindow() {
  return (
    <Box component="main" sx={{ minHeight: "100vh", display: "grid", placeItems: "center", p: 4 }}>
      <Box sx={{ textAlign: "center" }}>
        <Typography variant="h5" component="h1">
          Model Matrix
        </Typography>
        <Typography color="text.secondary">
          Provider, ruoli e consumo di token: in arrivo.
        </Typography>
      </Box>
    </Box>
  );
}
