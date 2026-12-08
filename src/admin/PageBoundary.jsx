import React from "react";
import { isChunkError, retryFailedPages } from "../lazyPage";
import { crashHeal } from "../storageDoctor";

/**
 * Around a page that loads on demand (6 Dec 2026, speed v1). If its script cannot be downloaded even after the
 * automatic retries — a slow or broken connection — the page says so with "Try again" (which downloads it afresh)
 * instead of taking the whole private area down. Any other error while drawing the page is shown the same way.
 * Drawing a page never places an order.
 */
export default class PageBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  // "Try again": a page whose script could not arrive downloads afresh; the page is drawn again
  retry = () => {
    retryFailedPages();
    this.setState({ error: null });
  };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error("[vdesk] a page could not be shown:", error, info && info.componentStack);
    // 7 Dec 2026: crashing twice within two minutes resets this browser's saved app state once and reloads (storageDoctor.js)
    if (!isChunkError(error) && crashHeal()) window.location.reload();
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunk = isChunkError(error);
    return (
      <main className="adm-center">
        <section className="adm-card" role="alert">
          <h1 className="adm-h1">{chunk ? "This page could not be downloaded" : "This page could not be shown"}</h1>
          <p className="adm-lead">
            {chunk
              ? "The connection is slow or was interrupted while the page was on its way. Nothing was changed and no order was sent."
              : `Something went wrong while drawing this page (${String(error.message || error)}). Nothing was changed and no order was sent.`}
          </p>
          <p>
            <button type="button" className="adm-btn adm-btn--solid" onClick={this.retry}>
              Try again
            </button>{" "}
            <button type="button" className="adm-btn adm-btn--ghost" onClick={() => window.location.reload()}>
              Reload the page
            </button>
          </p>
        </section>
      </main>
    );
  }
}
