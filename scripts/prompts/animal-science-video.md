Create one production-ready English vertical short-video package for niche "animal science / surprising biology".

Topic: how octopus arms sense chemicals and coordinate semi-independently.
Audience: general English-speaking viewers.
Target duration: 45 seconds.
Tone: curious, vivid, scientifically careful. Avoid unsupported absolutes and sensational misinformation.
Do not mention history, mountains, avalanches, climbing, or fatalities.

Return ONLY valid JSON, no markdown, using this shape:
{
  "title": "short compelling title",
  "topic": "specific topic",
  "angle": "one-sentence angle",
  "summary": "one-sentence summary",
  "hook": "first spoken sentence",
  "script": "complete narration, about 105-120 words",
  "duration": 45,
  "scenes": [
    {
      "sceneIndex": 0,
      "narration": "exact consecutive excerpt of script",
      "visualPrompt": "detailed cinematic 9:16 visual; no text, logo, captions, letters, or watermark",
      "durationMs": 5000,
      "motion": "zoom-in",
      "transition": "fade"
    }
  ]
}

Requirements:
- 8 to 10 scenes, indexes consecutive from 0.
- Scene narration segments concatenate in order to the complete script without omitted ideas.
- Sum durationMs between 42000 and 48000.
- motion must be one of: zoom-in, zoom-out, pan-left, pan-right, static.
- transition must be one of: fade, smooth-left, dissolve.
- Visuals must be scientifically plausible, cohesive, cinematic, portrait 9:16, subject inside subtitle-safe margins.
