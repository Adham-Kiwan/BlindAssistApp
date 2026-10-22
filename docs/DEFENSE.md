# Defense cheat-sheet (instructor Q&A)

Short, honest answers to questions an instructor is likely to ask, grouped by service. Add entries as each service is built. Keep answers in your own words — you must be able to explain every line.

## Whole system

- **Why WebRTC instead of RTSP/HLS?** Sub-second latency, built into phones and browsers, no plugin. HLS adds several seconds; RTSP is not browser-friendly. MediaMTX accepts WebRTC (WHIP) and offers WebRTC (WHEP) and RTSP (for ffmpeg).
- **Why a separate Python service?** OpenCV, Tesseract, YOLO and CLIP are Python-first; Express stays the orchestrator.
- **How do you guarantee the assistant never says "safe"?** Three layers: prompt instruction, abstain-before-call when evidence is weak, and a banned-phrase filter in English and French that replaces the answer with a fixed "I'm not sure" message. Verified with adversarial prompts in Phase 9.
- **Privacy?** No face recognition, no audio stored, retention job deletes old frames, delete-all button, consenting testers only.

## Per service (fill in as you build)

- Vision: _(Phase 1)_
- Database & search: _(Phase 2)_
- Streaming: _(Phase 3)_
- Mobile: _(Phase 4, 7)_
- Dashboard: _(Phase 5)_
- Assistant: _(Phase 6)_
- Bonus: _(Phase 8)_
- Evaluation: _(Phase 9)_
