"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";

interface SectionErrorBoundaryProps {
  sectionName: string;
  children: ReactNode;
}

interface SectionErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

export class SectionErrorBoundary extends Component<
  SectionErrorBoundaryProps,
  SectionErrorBoundaryState
> {
  state: SectionErrorBoundaryState = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: Error): SectionErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || "Unexpected rendering error",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep console logging minimal and structured for diagnostics
    if (process.env.NODE_ENV !== "test") {
      console.error(`[SectionErrorBoundary:${this.props.sectionName}]`, error, info.componentStack);
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: null });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <section
          role="alert"
          aria-label={`${this.props.sectionName} error`}
          className="border border-[#CCCCCC] bg-[#F4F4F4] p-4 text-[13px] text-[#333333] space-y-2"
        >
          <p className="font-bold text-[#333333]">
            Unable to render {this.props.sectionName}
          </p>
          <p className="text-[#666666] text-[12px]">
            {this.state.errorMessage ?? "This section encountered an unexpected error."}
          </p>
          <button
            type="button"
            onClick={this.handleReset}
            className="px-3 py-1 border border-[#333333] bg-white hover:bg-[#EEEEEE] text-[12px] font-semibold text-[#333333] cursor-pointer"
          >
            Retry section
          </button>
        </section>
      );
    }

    return this.props.children;
  }
}
