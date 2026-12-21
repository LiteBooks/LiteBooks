/*
 * Motion effects in the style of Aceternity UI (ui.aceternity.com), adapted to
 * LiteBooks' tokens and kept subtle: this is an app people work in daily.
 */
import { useEffect, useRef } from "react";
import { animate, motion, useInView, useMotionTemplate, useMotionValue, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";

/** A card with a soft green glow that follows the pointer (Aceternity "Card Spotlight"). */
export function SpotlightCard({ className, children, as: Component = "div", radius = 320, ...props }) {
  const x = useMotionValue(-radius);
  const y = useMotionValue(-radius);
  const glow = useMotionTemplate`radial-gradient(${radius}px circle at ${x}px ${y}px, color-mix(in oklch, var(--primary) 11%, transparent), transparent 70%)`;
  const edge = useMotionTemplate`radial-gradient(${radius * 0.6}px circle at ${x}px ${y}px, color-mix(in oklch, var(--primary) 45%, transparent), transparent 70%)`;
  const onMove = (event) => {
    const rect = event.currentTarget.getBoundingClientRect();
    x.set(event.clientX - rect.left);
    y.set(event.clientY - rect.top);
  };
  const onLeave = () => { x.set(-radius); y.set(-radius); };
  return (
    <Component onPointerMove={onMove} onPointerLeave={onLeave} className={cn("group/spot relative isolate overflow-hidden rounded-xl border border-border bg-surface shadow-xs", className)} {...props}>
      {/* Border highlight: a masked layer so only the 1px edge lights up. */}
      <motion.div aria-hidden className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit] p-px opacity-0 transition-opacity duration-300 group-hover/spot:opacity-100 [mask:linear-gradient(#000_0_0)_content-box_exclude,linear-gradient(#000_0_0)]" style={{ background: edge }} />
      <motion.div aria-hidden className="pointer-events-none absolute inset-0 -z-10 opacity-0 transition-opacity duration-300 group-hover/spot:opacity-100" style={{ background: glow }} />
      {children}
    </Component>
  );
}

/** Counts up to a value when it scrolls into view (Aceternity/Magic "Number Ticker"). */
export function NumberTicker({ value, format = (n) => n.toLocaleString(), className }) {
  const ref = useRef(null);
  const inView = useInView(ref, { once: true });
  const reduced = useReducedMotion();
  const previous = useRef(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const target = Number(value) || 0;
    if (reduced || !inView) { node.textContent = format(reduced ? target : previous.current); if (!reduced) return undefined; }
    const controls = animate(previous.current, target, {
      duration: 0.9,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => { node.textContent = format(latest); },
    });
    previous.current = target;
    return () => controls.stop();
  }, [value, inView, reduced]);
  return <span ref={ref} className={cn("num", className)}>{format(0)}</span>;
}

/** A faint grid that fades out at the edges (Aceternity "Grid Background"). */
export function GridBackground({ className }) {
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 [background-image:linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_72%)]", className)} />
  );
}

/** Slow-drifting light beams (Aceternity "Background Beams"), for the sign-in screen. */
export function BackgroundBeams({ className }) {
  const paths = Array.from({ length: 14 }, (_, i) => {
    const o = i * 26;
    return `M${-380 + o} ${-189 - i * 6}C${-380 + o} ${-189 - i * 6} ${-312 + o} ${216 - i * 6} ${152 + o} ${343 - i * 6}C${616 + o} ${470 - i * 6} ${684 + o} ${875 - i * 6} ${684 + o} ${875 - i * 6}`;
  });
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 overflow-hidden [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]", className)}>
      <svg className="absolute h-full w-full" viewBox="0 0 696 316" fill="none" preserveAspectRatio="xMidYMid slice">
        {paths.map((d, i) => <path key={`base-${i}`} d={d} stroke="var(--border)" strokeOpacity="0.5" strokeWidth="0.5" />)}
        {paths.map((d, i) => (
          <motion.path key={`beam-${i}`} d={d} stroke={`url(#beam-${i})`} strokeWidth="0.8" strokeOpacity="0.8" />
        ))}
        <defs>
          {paths.map((_, i) => (
            <motion.linearGradient
              key={i}
              id={`beam-${i}`}
              initial={{ x1: "0%", x2: "0%", y1: "0%", y2: "0%" }}
              animate={{ x1: ["0%", "100%"], x2: ["0%", "95%"], y1: ["0%", "100%"], y2: ["0%", `${93 + (i % 5)}%`] }}
              transition={{ duration: 9 + (i % 6) * 2, ease: "easeInOut", repeat: Infinity, delay: i * 0.6 }}
            >
              <stop stopColor="var(--primary)" stopOpacity="0" />
              <stop stopColor="var(--primary)" />
              <stop offset="32.5%" stopColor="oklch(0.8 0.14 75)" />
              <stop offset="100%" stopColor="oklch(0.8 0.14 75)" stopOpacity="0" />
            </motion.linearGradient>
          ))}
        </defs>
      </svg>
    </div>
  );
}
