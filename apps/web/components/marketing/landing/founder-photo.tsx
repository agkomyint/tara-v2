"use client";

import { useRef } from "react";
import Image from "next/image";

/**
 * Portrait printed in the accent colour (a duotone made with a multiply blend). On hover the real colours come
 * through, the portrait tilts a few degrees toward the pointer and a soft light follows it.
 */
export function FounderPhoto({ name }: { name: string }) {
  const frame = useRef<HTMLDivElement>(null);

  function track(event: React.PointerEvent<HTMLDivElement>) {
    const element = frame.current;
    if (!element || event.pointerType !== "mouse" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const box = element.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    element.style.setProperty("--light-x", `${x * 100}%`);
    element.style.setProperty("--light-y", `${y * 100}%`);
    element.style.setProperty("--tilt-x", `${(0.5 - y) * 6}deg`);
    element.style.setProperty("--tilt-y", `${(x - 0.5) * 6}deg`);
  }

  function reset() {
    const element = frame.current;
    if (!element) return;
    for (const property of ["--light-x", "--light-y", "--tilt-x", "--tilt-y"]) element.style.removeProperty(property);
  }

  return (
    <div className="[perspective:900px]">
      <div
        ref={frame}
        onPointerMove={track}
        onPointerLeave={reset}
        className="group relative isolate aspect-[4/5] w-full max-w-72 overflow-hidden rounded-lg border border-border bg-accent transition-transform duration-300 ease-out [transform:rotateX(var(--tilt-x,0deg))_rotateY(var(--tilt-y,0deg))] lg:max-w-none"
      >
        <Image
          src="/brand/platform/founder.png"
          alt={`${name}, founder of TaraSpace`}
          width={400}
          height={400}
          unoptimized
          className="size-full object-cover object-top mix-blend-multiply grayscale contrast-125 transition-[filter] duration-700 ease-out group-hover:grayscale-0 group-hover:contrast-100"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-0 mix-blend-soft-light transition-opacity duration-300 group-hover:opacity-100"
          style={{ background: "radial-gradient(circle at var(--light-x, 50%) var(--light-y, 30%), rgb(255 255 255 / 0.55), transparent 55%)" }}
        />
      </div>
    </div>
  );
}
