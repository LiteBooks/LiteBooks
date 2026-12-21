// Shared motion presets so every animation in the app moves the same way.
export const easeOut = [0.22, 1, 0.36, 1];
export const spring = { type: "spring", stiffness: 420, damping: 34, mass: 0.8 };
export const softSpring = { type: "spring", stiffness: 260, damping: 30 };

export const fadeUp = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.35, ease: easeOut } },
};

export const stagger = (step = 0.04) => ({
  animate: { transition: { staggerChildren: step } },
});
