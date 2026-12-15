import { Component, type ReactNode } from 'react';
import styles from './errorboundary.module.scss';

/**
 * Page-level error boundary: a crashing page shows a reload card instead of
 * a blank window, and the shell (navigation, title bar) stays usable. The
 * shell remounts this per route (keyed by route hash), so navigating away
 * clears the error state automatically.
 */
interface ErrorBoundaryProps {
  title: string;
  body: string;
  reloadLabel: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <section className={styles.card} role="alert">
          <h2 className={styles.title}>{this.props.title}</h2>
          <p className={styles.body}>{this.props.body}</p>
          <p className={styles.message}>{this.state.error.message}</p>
          <button type="button" className={styles.reload} onClick={() => window.location.reload()}>
            {this.props.reloadLabel}
          </button>
        </section>
      );
    }
    return this.props.children;
  }
}
