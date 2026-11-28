import { Component, type ReactNode } from "react";
import { Alert, Button } from "@mui/material";

interface Props {
  children: ReactNode;
}

/** Catches a failed lazy load of the editor chunk and offers a retry. */
export class EditorErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Alert
        severity="error"
        role="alert"
        action={
          <Button color="inherit" size="small" onClick={() => this.setState({ failed: false })}>
            Riprova
          </Button>
        }
      >
        Impossibile caricare l'editor.
      </Alert>
    );
  }
}
