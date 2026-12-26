/* Sample data for WhipScribe Challenge 01 — Next Pass
 * Includes:
 * 1) Single-speaker recording (`long.m4a`) matching the exact text in `after/*.png`,
 *    regrouped cleanly into complete thoughts while keeping exact Whisper timestamps.
 * 2) Four-speaker meeting (`mobile-launch-sync.m4a`) specifically designed to test
 *    320px speaker labels, speaker filtering, and decision timestamps.
 */

window.WHIP_DATA = {
  single: {
    id: "rec-long",
    title: "long.m4a",
    durationSec: 104,
    durationLabel: "1m 44s",
    language: "EN",
    createdAt: "Sep 12, 2026 · 12:46 PM",
    fileSize: "1.8 MB · M4A",
    previewPercent: 48,
    remainingLabel: "56 seconds left",
    isMultiSpeaker: false,
    speakers: [],
    segments: [
      {
        id: "s0",
        start: 0,
        end: 3,
        text: "Thanks everyone for joining the quarterly planning review."
      },
      {
        id: "s1",
        start: 3,
        end: 9,
        text: "I want to move quickly today because we have a lot to cover and several people have a hard stop at the top of the hour."
      },
      {
        id: "s2",
        start: 9,
        end: 13,
        text: "First, the numbers. Revenue came in 11% above forecast."
      },
      {
        id: "s3",
        start: 13,
        end: 20,
        text: "Most of that came from the enterprise segment, where three of the five deals we expected in the next quarter closed early."
      },
      {
        id: "s4",
        start: 20,
        end: 26,
        text: "The self-serve business was flat. Trials were up, but conversion to paid slipped by about a point and a half."
      },
      {
        id: "s5",
        start: 26,
        end: 29,
        text: "And we think that is mostly the onboarding change we shipped in July."
      },
      {
        id: "s6",
        start: 29,
        end: 35,
        text: "Second, the mobile launch. We are moving it from October to the first week of November."
      },
      {
        id: "s7",
        start: 35,
        end: 48,
        text: "The accessibility audit found 11 issues, four of them blocking."
      }
    ],
    summary: {
      overview:
        "Quarterly planning update covering stronger-than-expected enterprise revenue (+11% vs forecast), flat self-serve conversion tied to July's onboarding change, and a 3-week slip in the mobile launch to resolve 4 blocking accessibility issues.",
      bullets: [
        "Enterprise closed 3 of 5 next-quarter deals early, driving revenue 11% above forecast.",
        "Self-serve trial volume rose, but trial-to-paid conversion dropped ~1.5 points after July onboarding changes.",
        "Mobile launch moved from October to the first week of November to fix 4 blocking accessibility audit items."
      ],
      quotes: [
        { start: 10, text: "Revenue came in 11% above forecast." },
        { start: 26, text: "We think that is mostly the onboarding change we shipped in July." },
        { start: 29, text: "We are moving the mobile launch from October to the first week of November." }
      ]
    },
    chatSeed: [
      {
        role: "user",
        text: "Why did the mobile launch move to November?"
      },
      {
        role: "assistant",
        text: "The accessibility audit uncovered 11 issues, including four blocking issues that need to be resolved before release.",
        cite: { start: 35, label: "0:35" }
      }
    ]
  },

  fourSpeakers: {
    id: "rec-meeting",
    title: "mobile-launch-sync.m4a",
    durationSec: 252,
    durationLabel: "4m 12s",
    language: "EN",
    createdAt: "Sep 14, 2026 · 10:15 AM",
    fileSize: "4.6 MB · M4A",
    previewPercent: 100,
    remainingLabel: null,
    isMultiSpeaker: true,
    speakers: [
      { id: "spk0", name: "Priya", initials: "P", role: "PM", theme: 0, dot: "#3f6212" },
      { id: "spk1", name: "Arjun", initials: "A", role: "iOS", theme: 1, dot: "#1d4ed8" },
      { id: "spk2", name: "Maya", initials: "M", role: "Design", theme: 2, dot: "#c2410c" },
      { id: "spk3", name: "Dev", initials: "D", role: "QA", theme: 3, dot: "#0f766e" }
    ],
    segments: [
      {
        id: "m0",
        speakerId: "spk0",
        start: 0,
        end: 14,
        text: "Let's decide on the mobile release date first. Dev, how many of the four blocking accessibility fixes are verified on real phones?"
      },
      {
        id: "m1",
        speakerId: "spk3",
        start: 14,
        end: 31,
        text: "Three are passing on both iPhone SE at 320px and Pixel 7. The only blocker left is VoiceOver focus trapping inside the download bottom sheet."
      },
      {
        id: "m2",
        speakerId: "spk1",
        start: 31,
        end: 49,
        text: "I have the focus-trap patch ready and tested in Safari. Once Maya signs off on the collapsed player height, we can merge before 4 PM today."
      },
      {
        id: "m3",
        speakerId: "spk2",
        start: 49,
        end: 68,
        text: "Already checked it on 320px — reclaiming 74 pixels when audio is unavailable makes a huge difference. Ship the patch and lock Nov 4 for launch.",
        decision: "Decision · Lock Nov 4 mobile launch"
      },
      {
        id: "m4",
        speakerId: "spk0",
        start: 68,
        end: 86,
        text: "Agreed. We lock November 4, keep the free preview card inline at 48%, and run one final screen-reader pass tomorrow morning."
      },
      {
        id: "m5",
        speakerId: "spk3",
        start: 86,
        end: 102,
        text: "Sounds good — I'll attach the VoiceOver and TalkBack checklist to the release ticket by noon."
      }
    ],
    summary: {
      overview:
        "Four-person launch review finalizing November 4 for the mobile release once the download sheet focus-trap patch merges today.",
      bullets: [
        "3 of 4 accessibility blockers verified on iPhone SE (320px) and Pixel 7.",
        "Arjun merging the download sheet focus-trap fix before 4 PM today.",
        "Team locked November 4 launch date with a final VoiceOver/TalkBack pass tomorrow."
      ],
      quotes: [
        { start: 14, text: "Three are passing on both iPhone SE at 320px and Pixel 7." },
        { start: 49, text: "Ship the patch and lock Nov 4 for launch." }
      ]
    },
    chatSeed: [
      {
        role: "user",
        text: "What was the final decision on launch date?"
      },
      {
        role: "assistant",
        text: "Maya and Priya locked November 4 once Arjun merges the download-sheet focus trap fix today.",
        cite: { start: 49, label: "0:49" }
      }
    ]
  }
};
