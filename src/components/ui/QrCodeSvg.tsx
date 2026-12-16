import type { QrVectorData } from "@/lib/qr-core";

export function QrCodeSvg({
  vector,
  size = 144,
  label,
  className = "",
  darkColor = "#0B172A",
  lightColor = "#FFFFFF",
}: {
  vector: QrVectorData;
  size?: number;
  label: string;
  className?: string;
  darkColor?: string;
  lightColor?: string;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${vector.viewBoxSize} ${vector.viewBoxSize}`}
      width={size}
      height={size}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      className={className}
    >
      <title>{label}</title>
      <rect width={vector.viewBoxSize} height={vector.viewBoxSize} fill={lightColor} />
      <path d={vector.pathD} fill={darkColor} />
    </svg>
  );
}
