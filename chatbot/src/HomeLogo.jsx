import React, { useId } from "react";
import "./home-logo.css";

// Orqestra Resonance Orbit emblem: outer open orbit + counter-oriented inner conductor arc + satellite node.
const outerOrbitPath = "M78.12 57.21 A31.5 31.5 0 1 1 60.31 19.00";
const innerArcPath = "M34.28 44.32 A14.2 14.2 0 1 1 42.00 60.87";
const orbitTracePath =
  "M48 16.5 C65.397 16.5 79.5 30.603 79.5 48 C79.5 65.397 65.397 79.5 48 79.5 C30.603 79.5 16.5 65.397 16.5 48 C16.5 30.603 30.603 16.5 48 16.5";

export default function HomeLogo() {
  const identity = useId().replaceAll(":", "");
  const gradient = `home-logo-gradient-${identity}`;
  const nodeGradient = `home-logo-node-${identity}`;
  const glow = `home-logo-glow-${identity}`;
  return (
    <div className="home-logo" aria-hidden="true">
      <svg
        className="home-logo-glyph"
        viewBox="0 0 96 96"
        width="64"
        height="64"
        fill="none"
        focusable="false"
      >
        <defs>
          <linearGradient
            id={gradient}
            x1="16"
            y1="16"
            x2="80"
            y2="80"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="var(--home-logo-blue)" />
            <stop offset="0.52" stopColor="var(--home-logo-cyan)" />
            <stop offset="1" stopColor="var(--home-logo-teal)" />
          </linearGradient>
          <linearGradient
            id={nodeGradient}
            x1="68"
            y1="26"
            x2="84"
            y2="42"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="var(--home-logo-cyan)" />
            <stop offset="1" stopColor="var(--home-logo-teal)" />
          </linearGradient>
          <filter
            id={glow}
            x="-60%"
            y="-60%"
            width="220%"
            height="220%"
            colorInterpolationFilters="sRGB"
          >
            <feGaussianBlur stdDeviation="2.6" />
          </filter>
        </defs>
        <g stroke={`url(#${gradient})`} fill="none">
          <circle
            className="home-logo-ring home-logo-ring-first"
            cx="48"
            cy="48"
            r="31.5"
          />
          <circle
            className="home-logo-ring home-logo-ring-second"
            cx="48"
            cy="48"
            r="31.5"
          />
          <path
            className="home-logo-aura"
            d={outerOrbitPath}
            pathLength="1"
            strokeWidth="12.5"
            strokeLinecap="round"
            filter={`url(#${glow})`}
          />
          <path
            className="home-logo-stroke home-logo-outer"
            d={outerOrbitPath}
            pathLength="1"
            strokeWidth="9.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            className="home-logo-stroke home-logo-inner"
            d={innerArcPath}
            pathLength="1"
            strokeWidth="7.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
        <circle
          className="home-logo-node"
          cx="76.55"
          cy="34.69"
          r="6.6"
          fill={`url(#${nodeGradient})`}
        />
        <path
          className="home-logo-tracer home-logo-tracer-glow"
          d={orbitTracePath}
          pathLength="1"
          stroke="var(--home-logo-highlight)"
          strokeWidth="6.5"
          strokeLinecap="round"
          filter={`url(#${glow})`}
        />
        <path
          className="home-logo-tracer"
          d={orbitTracePath}
          pathLength="1"
          stroke="var(--home-logo-highlight)"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <g
          className="home-logo-head"
          style={{ offsetPath: `path("${orbitTracePath}")` }}
        >
          <circle
            r="7"
            fill="var(--home-logo-cyan)"
            opacity=".72"
            filter={`url(#${glow})`}
          />
          <circle
            r="3.4"
            fill="var(--home-logo-head-core)"
            stroke="var(--home-logo-teal)"
            strokeWidth="2"
          />
        </g>
      </svg>
    </div>
  );
}
