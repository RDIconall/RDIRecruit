// Default RDI Executive Assistant grading rubric. Seeded for a job whose title is
// one of EXECUTIVE_ASSISTANT_TITLES when no rubric has been saved yet. Editing
// + saving in the app persists a per-job override to job_rubrics.rubric_md, which
// then takes precedence over this template.
//
// Source: RDI_Executive_Assistant_Candidate_Grading_Rubric_COMPLETE_v2.md

/** Full posting titles this rubric is seeded for; compared whole, not as substrings. */
export const EXECUTIVE_ASSISTANT_TITLES = ["Executive Assistant", "Executive Assistant to the CEO"];

export const EA_RUBRIC_TEMPLATE = `# RDI Executive Assistant Candidate Grading Rubric

## Purpose

Use this rubric to evaluate candidates for the Executive Assistant to the CEO role at RDI based on their resume, application answers, written responses, interview notes, and practical writing sample.

This role is not a general administrative assistant role, office manager role, recruiter role, Chief of Staff role, or strategy role. It is a high-trust, high-ownership Executive Assistant role supporting one demanding CEO directly.

The core question is:

> **Will this person reduce the CEO's cognitive load within 30 days, or will they become another person the CEO has to manage?**

A good EA does not merely complete assigned tasks. A good EA reduces reminders, decisions, rework, missed follow-ups, context switching, and preventable interruptions. The output is not a clean task list. The output is a CEO with fewer open loops.

---

## Role Context

RDI is a small, fast-moving IVD-focused CRO. The CEO's time is the company's most constrained resource. This role exists to protect that time.

The EA will own:

- CEO calendar management and gatekeeping
- CEO inbox triage and selected responses
- Meeting prep and background briefings
- Follow-up tracking and chasing commitments to closure
- Drafting emails and short communications in the CEO's voice
- Logistics for sponsor meetings, client visits, travel, and leadership meetings
- Coordination across leadership on shared timelines
- Occasional personal logistics, expenses, errands, and practical support

This role requires someone who wants to be excellent at executive support. It is not a stepping stone into strategy, Chief of Staff, HR, recruiting, or general operations.

---

## Existing Team Context / Gap to Fill

RDI does not need a generic admin. RDI needs someone who gives Conall time and attention back immediately.

Conall's bottleneck is not only calendar volume. It is the number of open loops, half-routed conversations, follow-ups, reminders, introductions, interview logistics, client scheduling issues, investor/admin tasks, and practical frictions that require his attention because no one else is fully holding them.

The EA is being hired to reduce cognitive load, not create a new management lane.

The candidate must be able to:

- Protect Conall's calendar without needing every prioritization rule explained.
- Triage communication and surface what actually matters.
- Chase follow-ups without making Conall remember to chase the chaser.
- Draft in a direct, plainspoken voice.
- Notice loose ends and close them.
- Handle mundane work without status friction.
- Work with Lara, Marielle, Nabbe, Kaptan/offshore admin, and other internal operators without turning coordination into drama.
- Become more useful every week by learning Conall's patterns.

The failure mode is an EA who is pleasant, organized, and hardworking but still needs Conall to manage the work. That person adds coordination load instead of removing it.

The strongest candidate is a logistics-and-judgment complement. They do not need to be strategic in the abstract. They need to reliably make the CEO less burdened.

---

## Evaluation Inputs

Evaluate only based on job-relevant information from:

1. Resume
2. Application answers
3. Written screening answers
4. Video transcript or interview notes, if provided
5. Writing sample, if provided
6. References, if available

Do not infer or score based on protected characteristics, age, race, ethnicity, religion, disability, family status, marital status, gender, sexual orientation, national origin, health, appearance, or any non-job-related personal information.

Do not penalize candidates for career gaps unless the candidate's explanation directly creates a job-related concern, such as inability to commit to an in-office full-time role.

---

## Overall Recommendation Categories

Assign one recommendation.

### Strong Advance

Candidate should move to serious interview, reference check, or practical trial if the screen is already complete.

Use this only when the candidate shows strong evidence of direct principal support, calendar/inbox/follow-through ownership, clear writing, and low-ego execution fit.

### Advance

Candidate is plausible and worth testing further through tailored questions or a practical writing prompt.

Use this when the candidate has relevant experience but one or two areas need clarification.

### Hold / Maybe

Candidate has some useful signal but is missing important evidence or has unresolved concerns.

Use this when the pipeline is limited or the candidate may be useful as a backup.

### Reject

Candidate does not show enough evidence for this specific role or appears misaligned with the role's actual demands.

Reject if the candidate is mainly an office manager, general admin, HR/recruiting coordinator, team assistant, remote-only EA, aspiring Chief of Staff, or status-oriented candidate without strong execution evidence.

---

## Scoring Summary

Score candidates out of 100.

| Category | Weight |
|---|---:|
| Single-principal executive support | 20 |
| Calendar, inbox, and follow-through ownership | 20 |
| Writing, communication, and judgment | 15 |
| Speed, ambiguity, and practical execution | 15 |
| Humility / low-ego service orientation | 15 |
| Grit and perseverance | 10 |
| Logistics fit | 5 |
| **Total** | **100** |

Suggested score interpretation:

| Score | Meaning |
|---:|---|
| 85-100 | Strong Advance |
| 72-84 | Advance |
| 60-71 | Hold / Maybe |
| <60 | Reject |

A candidate can score well numerically and still be rejected if there is a hard-gate issue.

---

## Hard Gates

These should usually be required before advancing.

### Required or near-required

- Has meaningful EA or senior executive support experience
- Has supported one CEO, founder, managing partner, owner, or similarly demanding principal
- Has direct calendar ownership experience
- Has evidence of inbox, drafting, follow-up, logistics, or meeting prep ownership
- Can work full-time in person in Van Nuys / Los Angeles area if required
- Is legally authorized to work in the United States, if this is a stated role requirement
- Compensation expectations are not obviously incompatible with the role
- Can reduce founder cognitive load, not merely complete assigned admin tasks

### Founder-Load Gate

Usually reject or heavily discount if the candidate cannot show evidence of reducing a principal's cognitive load. Calendar management alone is not enough. Look for ownership of prioritization, follow-up, drafting, routing, preparation, and closing loops.

### Usually reject if

- Mostly office manager experience without true principal support
- Mostly admin coordinator experience without senior executive ownership
- Mostly HR/recruiting/coordinator background
- Mostly team assistant supporting many executives shallowly
- Wants a Chief of Staff, strategy, operations, or leadership-track role more than an EA role
- Remote-only pattern or clear reluctance toward in-office work
- Cannot show examples of calendar ownership, inbox management, follow-up tracking, or executive writing
- Application answers are vague, generic, or overly polished without evidence
- Writing is poor, inflated, evasive, or not usable
- Candidate appears status-conscious, luxury/celebrity-adjacent, or star-struck without low-ego execution evidence
- Needs constant clarification on routine executive-support decisions
- Treats every ambiguity as something to escalate
- Sends polished updates but does not actually close the loop
- Requires Conall to remember what they are supposed to remember
- Wants the role because of proximity to the CEO more than because they want to own executive support

---

# Category Scoring Details

For each category, assign a 1-5 subscore, then convert to the weighted score.

Weighted score formula:

> category weighted score = (subscore / 5) x category weight

---

## 1. Single-Principal Executive Support — 20 points

This is the most important resume filter.

The role requires deep support for one demanding principal, not shallow support across a large executive team.

### 5 - Excellent

- Primary EA to CEO, founder, managing partner, owner, or equivalent
- Supported one principal deeply and daily
- Clearly owned the principal's workflow, schedule, communications, and follow-up
- Has worked in a demanding, high-trust executive relationship
- Experience appears directly transferable to supporting Conall

### 4 - Strong

- Has meaningful senior executive support experience
- May have supported more than one executive but shows deep ownership of one principal
- Some evidence of close daily access and judgment

### 3 - Mixed

- Supported executives but unclear depth of ownership
- May have been part of an executive admin team
- May have supported several executives but not deeply owned one principal

### 2 - Weak

- General admin, coordinator, office manager, HR, or operations support with limited principal ownership
- Executive support exists but appears shallow or occasional

### 1 - Poor

- No meaningful executive support experience
- No evidence of supporting a single demanding principal

### Evidence to look for

Strong phrases:

- Primary EA to CEO
- Executive Assistant to Founder
- Supported Managing Partner
- Right hand to CEO
- Managed CEO calendar and inbox
- Prepared principal for meetings
- Drafted correspondence on behalf of CEO
- Tracked executive follow-ups

Weak phrases:

- Supported executive team
- Provided administrative support
- Coordinated calendars
- Assisted department heads
- Office operations
- Helped with special projects

---

## 2. Calendar, Inbox, and Follow-Through Ownership — 20 points

This role exists to protect the CEO's time and prevent commitments from being dropped.

### 5 - Excellent

Candidate has owned most or all of the following end-to-end:

- Complex calendar management
- Calendar gatekeeping and prioritization
- Inbox triage
- Drafting or sending emails on behalf of principal
- Meeting prep
- Follow-up tracking
- Chasing internal and external commitments
- Travel and logistics
- Action item management

### 4 - Strong

- Strong calendar and logistics ownership
- Some inbox, communication, or follow-up ownership
- Likely capable with some ramp

### 3 - Mixed

- Good scheduling and logistics experience
- Limited evidence of inbox, drafting, or chasing commitments
- May need meaningful direction

### 2 - Weak

- Mostly scheduling, booking, expenses, or admin tasks
- Little evidence of judgment or ownership

### 1 - Poor

- No clear evidence of calendar, inbox, or follow-through ownership

### RDI-specific interpretation

For RDI, follow-through is more important than scheduling polish. A candidate who can organize a complex calendar but cannot chase commitments to closure will fail. The best signal is repeated evidence that a principal stopped worrying about a category of work because the candidate owned it completely.

Look for examples where the candidate:

- Caught a missed commitment before the executive did.
- Prepared the executive before a meeting without being asked.
- Reprioritized a calendar based on business context.
- Routed a request to the right person and confirmed completion.
- Followed up across internal and external stakeholders until done.
- Created a simple system that made reminders unnecessary.

---

## 3. Writing, Communication, and Judgment — 15 points

This EA must be able to write in the CEO's voice: short, direct, practical, and clear.

### 5 - Excellent

- Resume and answers are crisp, specific, and low-fluff
- Candidate has drafted executive communications, client emails, board materials, memos, or sensitive messages
- Written answers show judgment about what to include and omit
- Writing is usable with little editing
- Tone is direct and professional, not corporate sludge

### 4 - Strong

- Clear writing with some evidence of executive drafting
- Mostly concise and specific
- Some editing may be needed but foundation is good

### 3 - Mixed

- Writing is adequate but generic
- Some fluff or over-explanation
- Limited proof of writing on behalf of a principal

### 2 - Weak

- Vague, wordy, corporate, inflated, or evasive writing
- Repeats buzzwords without evidence
- Writing sample would need major rewriting

### 1 - Poor

- Poor writing mechanics, unclear thinking, or unusable tone

### Strong writing style for this role

- Short sentences
- Clear ask
- Direct recommendation
- Practical context
- No performative warmth
- No long apology spirals
- No vague business language

### Weak writing style

- "I thrive in fast-paced environments" without example
- "I am passionate about supporting leaders" without evidence
- Long paragraphs that hide the point
- Too much emotional language
- Too polished but empty

---

## 4. Speed, Ambiguity, and Practical Execution — 15 points

RDI is small, fast, and not process-heavy. The EA must operate without perfect instructions.

### 5 - Excellent

- Has worked in founder-led, startup, private office, professional services, healthcare, biotech, clinical, legal, investment, real estate, or high-pressure client service environments
- Shows ability to make practical decisions quickly
- Can sequence priorities under pressure
- Has examples of fixing problems before the principal sees them
- Does not need spoon-feeding

### 4 - Strong

- Some evidence of high-paced or ambiguous environments
- Has handled competing priorities and last-minute changes well

### 3 - Mixed

- Can probably execute but mostly from structured environments
- May need adjustment to RDI's pace and ambiguity

### 2 - Weak

- Background is heavily bureaucratic or process-defined
- Answers suggest they wait for instructions or approval

### 1 - Poor

- No evidence of working in ambiguity or under pressure
- Appears likely to freeze, escalate too much, or need constant direction

### Strong evidence

- Last-minute travel/logistics fixes
- Managed rapid changes
- Supported CEO during fundraising, growth, crisis, launch, event, or transition
- Ran meeting logistics end-to-end
- Prioritized executive schedule under pressure
- Solved operational friction independently

---

## 5. Humility / Low-Ego Service Orientation — 15 points

This is a hard cultural filter.

The right candidate is not star-struck, status-conscious, delicate, or seeking glamour. They value usefulness over visibility.

### 5 - Excellent

- Comfortable doing unglamorous work well
- Shows pride in service, precision, and reliability
- Has handled both high-trust work and mundane tasks without resentment
- Does not need ceremony, status, or constant praise
- Takes direct feedback cleanly
- Wants to make the principal and company more effective, not become the center of attention

### 4 - Strong

- Generally low-ego and practical
- Some evidence of doing whatever was needed
- No obvious status-seeking concerns

### 3 - Mixed

- Says the right things but examples are limited
- May be fine but needs pressure-testing
- Could be more polished than gritty

### 2 - Weak

- Seems attracted to proximity, prestige, luxury, brand names, celebrities, or executive access
- Emphasizes being "in the room" more than making things run
- May view mundane work as beneath them

### 1 - Poor

- Status-oriented, high-maintenance, or obviously misaligned with a spartan execution culture
- Wants visibility, strategy, glamour, or lifestyle more than support execution

### RDI-specific interpretation

RDI is not a prestige EA role. There is no ceremony here. The candidate needs to be comfortable supporting a high-intensity CEO while also doing ordinary practical work well. Low ego does not mean passive. It means useful, direct, unoffended, and focused on outcomes.

Strong candidates do not need glamour. They take pride in making the system work.

### Green flags

- "No task too small" backed by real examples
- Has handled errands, logistics, room setup, scheduling messes, travel fixes, and follow-ups without drama
- Describes the work in practical terms
- Shows respect for building staff, vendors, internal teams, and junior people
- Has supported demanding people without turning it into personal drama

### Red flags

- Over-indexing on luxury, celebrity, entertainment, VIP, red carpet, fashion, or high-status environments
- Resume reads like a lifestyle brand
- Mentions impressive names but little ownership
- Wants to be a strategic partner without showing EA fundamentals
- Seems offended by direct feedback or practical tasks
- Application answers are polished but empty

Important nuance: entertainment, luxury, private-client, or high-profile experience is not automatically bad. Some candidates from those environments are excellent. The key distinction is whether they are a high-discretion, low-ego operator or a status-adjacent personality hire.

---

## 6. Grit and Perseverance — 10 points

RDI needs someone steady under pressure, not someone who only works well when the environment is polished and predictable.

### 5 - Excellent

- Has stayed through demanding, messy, understaffed, or high-pressure periods
- Can explain adversity without blaming everyone else
- Shows ownership and resilience
- Has dealt with difficult executives, urgent timelines, or operational chaos and remained useful
- Has examples of improving after feedback

### 4 - Strong

- Some evidence of resilience and persistence
- Career pattern mostly shows stability and follow-through

### 3 - Mixed

- May have worked hard, but examples are generic
- Some short tenure or ambiguity requiring clarification

### 2 - Weak

- Repeated short stints without good explanation
- Frames every difficulty as someone else's fault
- Little evidence of staying through hard periods

### 1 - Poor

- Appears brittle, blame-oriented, or likely to quit when the role becomes unglamorous or difficult

### Strong evidence

- Multi-year tenure in demanding roles
- Stayed through transition, acquisition, growth, crisis, fundraising, leadership change, or high-volume period
- Learned from mistakes
- Can describe direct feedback and behavioral change
- Does not overpersonalize hard environments

---

## 7. Logistics Fit — 5 points

This is a smaller category but can be a hard gate.

### 5 - Excellent

- LA-based or clearly commutable to Van Nuys
- Confirms full-time in-office availability
- Compensation expectations appear aligned
- Work authorization confirmed if required
- Start timing appears workable

### 3 - Mixed

- Some uncertainty around commute, compensation, availability, or timing

### 1 - Poor

- Remote-only, unrealistic commute, incompatible compensation, unclear authorization, or other practical blocker

---

## Candidate Pattern Recognition

### Best-fit profile

The strongest candidate likely has:

- 5+ years as EA to one CEO, founder, managing partner, principal, or owner
- Calendar and inbox ownership
- Executive writing/drafting experience
- Follow-up tracking and chasing experience
- Fast-paced or high-pressure environment experience
- Low ego and comfort with unglamorous work
- Stable career pattern or credible reasons for transitions
- Strong in-person logistics fit
- Direct, clear written communication

### Dangerous false-positive profile

Be careful with candidates who:

- Look impressive on paper because of high-status companies or people
- Interview well and are polished
- Talk about strategy, access, executives, events, or lifestyle
- Have weak evidence of inbox/calendar/follow-through ownership
- Have not supported one principal deeply
- Want the EA role as a stepping stone
- Need a lot of validation or do not handle direct feedback well

### Underrated strong profile

A candidate may be strong even without flashy brands if they:

- Have supported one demanding owner/founder/principal for years
- Handled everything from inbox to logistics to personal errands
- Write clearly
- Show calm, practical judgment
- Have strong references from the principal
- Have low-ego service orientation

---

## Application Answer Evaluation

Application answers should be judged for evidence, not polish.

### Strong answers

- Specific examples
- Clear ownership
- Practical sequence of action
- Shows judgment and prioritization
- Mentions follow-through and closing the loop
- Shows respect for stakeholders
- Does not overcomplicate simple problems

### Weak answers

- Generic phrases like "I would communicate and prioritize"
- No examples
- Vague claims of being organized
- Long but content-free answers
- Sounds like ChatGPT or corporate boilerplate
- Avoids direct questions
- Does not distinguish what they owned versus what others owned

---

## Important Judging Principles

1. Evidence beats adjectives.
2. Specific examples beat polished claims.
3. Single-principal ownership beats broad administrative exposure.
4. Low-ego execution beats status proximity.
5. Direct writing beats corporate polish.
6. Career pattern matters more than one impressive job.
7. Do not confuse event planning or office management with executive support.
8. Do not confuse Chief of Staff ambition with EA excellence.
9. Do not advance candidates who will require heavy management to become useful.
10. The best candidate is probably not the most impressive candidate. It is the candidate who has already done this job for a demanding principal and still wants to do it.
11. Do not advance a candidate because they are polished. Advance them because they have already made a demanding principal's life operationally lighter and can prove it with specific examples.
`;
