/**
 * The visual style, for email. The email is dark in every client:
 * each surface sets its colour explicitly, so light clients keep it dark and
 * dark clients have nothing to invert.
 */
export const COLORS = {
  background: "#0B0F14",
  surface: "#111827",
  text: "#E5E7EB",
  muted: "#9CA3AF",
  heading: "#B18CFF",
  subheading: "#FF2E88",
  link: "#06D6E8",
  button: "#B18CFF",
  buttonText: "#0B0F14",
  quote: "#FF7A00",
  rule: "#2A3544",
  accent: "#7C3AED",
} as const;

export const FONT = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** The email's outer width and the width its content (and images) fill. */
export const EMAIL_WIDTH = 600;
export const CONTENT_WIDTH = 536;
