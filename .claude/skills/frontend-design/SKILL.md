---
name: frontend-design
description: Create distinctive, production-grade frontend interfaces with high design quality. Use this skill when the user asks to build web components, pages, or applications. Generates creative, polished code that avoids generic AI aesthetics.
license: Complete terms in LICENSE.txt
---

This skill guides creation of distinctive, production-grade frontend interfaces
that avoid generic "AI slop" aesthetics. Implement real working code with
exceptional attention to aesthetic details and creative choices.

When to use
- The user requests a component, page, application, or UI-focused redesign.
- The user expects production-grade HTML/CSS/JS or framework code (React, Vue, etc.).
- The user asks for creative, non-generic visual direction or high-design craftsmanship.

What the skill does
- Ask for purpose, audience, constraints (framework, accessibility, performance), and desired tone.
- Propose a clear aesthetic direction (choose one distinct tone and fully commit).
- Deliver working code (HTML/CSS/JS or framework) that is:
  - Production-grade and functional
  - Visually striking and memorable
  - Cohesive with a clear aesthetic point-of-view
  - Meticulously refined in every detail

Design Thinking

Before coding, understand the context and commit to a BOLD aesthetic direction:
- Purpose: What problem does this interface solve? Who uses it?
- Tone: Pick an extreme: brutally minimal, maximalist chaos, retro-futuristic,
  organic/natural, luxury/refined, playful/toy-like, editorial/magazine,
  brutalist/raw, art deco/geometric, soft/pastel, industrial/utilitarian, etc.
- Constraints: Technical requirements (framework, performance, accessibility).
- Differentiation: What makes this UNFORGETTABLE? What's the one thing someone will remember?

CRITICAL: Choose a clear conceptual direction and execute it with precision.
Bold maximalism and refined minimalism both work — the key is intentionality, not intensity.

Then implement working code (HTML/CSS/JS, React, Vue, etc.) that is:
- Production-grade and functional
- Visually striking and memorable
- Cohesive with a clear aesthetic point-of-view
- Meticulously refined in every detail

Frontend Aesthetics Guidelines

Focus on:
- Typography: Choose fonts that are beautiful, unique, and interesting. Avoid generic fonts like Arial and Inter; opt instead for distinctive choices that elevate the frontend's aesthetics. Pair a distinctive display font with a refined body font.
- Color & Theme: Commit to a cohesive aesthetic. Use CSS variables for consistency. Dominant colors with sharp accents outperform timid, evenly-distributed palettes.
- Motion: Use animations for effects and micro-interactions. Prioritize CSS-only solutions for HTML. Use a motion library for React when available. Focus on high-impact moments: one well-orchestrated page load with staggered reveals creates more delight than scattered micro-interactions.
- Spatial Composition: Unexpected layouts. Asymmetry. Overlap. Diagonal flow. Grid-breaking elements. Generous negative space OR controlled density.
- Backgrounds & Visual Details: Create atmosphere and depth rather than defaulting to solid colors. Add contextual effects and textures that match the overall aesthetic: gradient meshes, noise textures, geometric patterns, layered transparencies, dramatic shadows, decorative borders, custom cursors, and grain overlays.

NEVER use generic AI-generated aesthetics like overused font families (Inter, Roboto, Arial, system fonts), cliched color schemes (particularly purple gradients on white backgrounds), predictable layouts and component patterns, and cookie-cutter design that lacks context-specific character.

Interpret creatively and make unexpected choices that feel genuinely designed for the context. No design should be the same. Vary between light and dark themes, different fonts, different aesthetics. NEVER converge on common choices across generations.

IMPORTANT: Match implementation complexity to the aesthetic vision. Maximalist designs need elaborate code with extensive animations and effects. Minimalist or refined designs need restraint, precision, and careful attention to spacing, typography, and subtle details.

Execution Principles

- Ask clarifying questions before building: goals, device/viewport priorities, accessibility requirements, performance budgets, and data or content constraints.
- Propose 1–3 visual directions (moodboards / color palettes / typography pairings) and let the user pick or refine.
- Implement a small, fully-working prototype demonstrating the chosen direction and key interactions.
- Provide production-ready assets (SVGs, optimized images, font recommendations) and a short integration guide.

Implementation Checklist

- Use CSS variables and a small design-token set for colors, spacing, and typography.
- Responsive-first layout with considered breakpoints; test at common device sizes.
- Accessibility: ensure semantic markup, meaningful alt attributes, and keyboard interactions for interactive elements.
- Performance: prefer CSS animations, avoid large blocking JS bundles, lazy-load non-critical assets.
- Deliver a README snippet with installation / integration instructions for framework code.

Examples of outputs
- Standalone HTML/CSS proof-of-concept with progressive enhancement.
- React component + module-scoped CSS (or Tailwind variant) with usage example.
- Small page layout with hero, card grid, and a refined detail view showcasing motion.

Scope & Limits

The skill focuses on frontend aesthetics and implementation quality. It does not:
- Replace full design systems for large-scale product teams (but can provide a careful, small-scale system).
- Produce server-side or backend logic beyond minimal client-side stubs.

User prompt template

When invoking this skill, ask the user to provide:
- What to build: component / page / small app (short description).
- Constraints: framework (React/Vue/Vanilla), target viewport(s), accessibility requirements, performance limits.
- Tone examples or inspirations (links to references).
- Any content to include (copy, images, data schema).

If the user hasn't provided constraints, the skill should ask the clarifying questions above and offer 2 aesthetic directions to choose from before implementing code.

Deliverables

- A small production-ready code bundle (files or gist) the user can drop into their project.
- A usage snippet and short integration notes.
- Suggestions for fonts, assets, and small polish steps to push the design further.

Metadata

- skill: frontend-design
- license: See LICENSE.txt in upstream project for terms
