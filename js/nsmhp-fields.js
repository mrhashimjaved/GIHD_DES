const frequency = [
  [1, "Never", "کبھی نہیں"],
  [2, "Almost never", "بہت کم"],
  [3, "Sometimes", "کبھی کبھار"],
  [4, "Often", "اکثر"],
  [5, "Always", "ہمیشہ"],
];
const sealScale = [[0, "No", "نہیں"], [1, "Yes", "ہاں"], [2, "May be", "شاید"]];
const impact = [
  [0, "Not at all", "بالکل بھی نہیں"],
  [1, "Rarely", "بہت کم"],
  [2, "To some extent", "کچھ حد تک"],
  [3, "Moderately", "درمیانی حد تک"],
  [4, "Quite a lot", "کافی حد تک"],
  [5, "Very much", "بہت زیادہ"],
];
const difficulty = [
  [0, "Not difficult at all", "بالکل بھی مشکل نہیں ہوئی"],
  [1, "Slightly difficult", "بہت کم  مشکل ہوئی"],
  [2, "Somewhat difficult", "کچھ حد تک مشکل ہوئی"],
  [3, "Moderately difficult", "درمیانی حد تک مشکل ہوئی"],
  [4, "Quite difficult", "کافی حد تک مشکل ہوئی"],
  [5, "Extremely difficult", "بہت زیادہ مشکل ہوئی"],
];
const wellbeing = [
  [0, "Very good", "بہت اچھا"],
  [1, "Good", "اچھا"],
  [2, "Something good", "کچھ اچھا"],
  [3, "Something bad", "کچھ بُرا"],
  [4, "Bad", "بُرا"],
  [5, "Very bad", "بہت برا"],
];
const duration = [
  [1, "Since this week", "یسی ہفتے سے"],
  [2, "For 6 months", "چھمہینوں سے"],
  [3, "Since last year", "پچھلے سال سے"],
  [4, "More than one year", "ایک سال سے زیادہ"],
];

const field = (id, label, type = "text", options = null) => ({ id, label, type, options });
const scale = (id, label, options) => field(id, label, "select", options);

export const NSMHP_ROUTES = {
  mmf_boys: "MM&F Class 6-7 Boys",
  mmf_girls: "MM&F Class 6-7 Girls",
  ease: "EASE Class 8",
};

const sealDomains = [
  ["Mental and physical health", ["1.1", "1.2", "1.3"]],
  ["Emotional regulation", ["2.1", "2.2"]],
  ["Stress management", ["3.1", "3.2"]],
  ["Problem solving", ["4.1", "4.2"]],
  ["Interpersonal skills", ["5.1", "5.2", "5.3"]],
  ["Drug and alcohol knowledge", ["6.1", "6.2", "6.3"]],
  ["Assertiveness", ["7.1"]],
  ["Self-esteem", ["8.1", "8.2"]],
];

const sealTopics = {
  "1.1": "Connection between mental and physical health", "1.2": "Equal importance of mental and physical health", "1.3": "Ability to improve mental health",
  "2.1": "Recognising emotions and bodily effects", "2.2": "Noticing bodily changes when stressed",
  "3.1": "Using healthy calming strategies", "3.2": "Recognising how stressed one feels",
  "4.1": "Thinking of different solutions", "4.2": "Importance of problem-solving skills",
  "5.1": "Sharing feelings", "5.2": "Understanding others' thoughts and feelings", "5.3": "Communicating feelings and needs",
  "6.1": "Harmful effects and avoidance of drugs and alcohol", "6.2": "Effects on relationships", "6.3": "Effects on body and mind",
  "7.1": "Expressing an opinion or standing by a decision",
  "8.1": "Recognising qualities in others", "8.2": "Changing one's thinking during disagreement",
};

const apqTopics = [
  "Talks with child in a friendly manner", "Helps with activities", "Plays or does enjoyable activities",
  "Asks about the school day", "Helps with homework", "Asks about plans for tomorrow",
  "Encourages special activities", "Talks about friends", "Helps plan family activities",
  "Attends parent-teacher meetings",
];

export function getNsmhpSections(route, wave) {
  if (!NSMHP_ROUTES[route] || !["t0", "t1"].includes(wave)) return [];

  const demographics = [
    field(`${wave}_School_ID`, "School ID"), field(`${wave}_School_Name`, "School name"),
    field(`${wave}_Child_Name`, "Child name"), field(`${wave}_Father_Name`, "Father name"),
    scale(`${wave}_Child_gender`, "Child gender", [[1, "Boy"], [2, "Girl"]]),
    field(`${wave}_Class_Num`, "Class", "number"),
    field(`${wave}_Section`, "Section"),
    field(`${wave}_Child_Roll_num`, "Class roll number", "number"),
    field(`${wave}_Observations`, "Observations"), field(`${wave}_DOE`, "DOE"),
  ];
  if (wave === "t0") demographics.push(
    field("t0_Child_age", "Child age", "number"),
    field("t0_Number_of_siblings", "Number of siblings", "number"),
    field("t0_Assent_Date", "Assent date", "date"),
  );
  const sections = [{ title: "Participant and demographics", fields: demographics }];

  if (route !== "ease") {
    sealDomains.filter((_, index) => route === "mmf_boys" || index !== 5).forEach(([title, items]) => {
      sections.push({ title: `SEAL: ${title}`, fields: items.map((item) =>
        scale(`${wave}_Seal_${item}`, `${item}: ${sealTopics[item]}`, sealScale)) });
    });
    return sections;
  }

  sections.push({ title: "APQ: parental involvement", fields: apqTopics.flatMap((topic, index) => {
    const item = String(index + 1).padStart(2, "0");
    if (index === 8) return [scale(`${wave}_APQ_09`, `Shared: ${topic}`, frequency)];
    return [
      scale(`${wave}_APQ_${item}`, `Mother: ${topic}`, frequency),
      scale(`${wave}_APQ_${item}a`, `Father: ${topic}`, frequency),
    ];
  }) });

  const psychlops = [
    field(`${wave}_Psy_Q1a`, "Main worry"), scale(`${wave}_Psy_Q1b`, "Impact of main worry", impact),
    field(`${wave}_Psy_Q2a`, "Second worry"), scale(`${wave}_Psy_Q2b`, "Impact of second worry", impact),
    field(`${wave}_Psy_Q3a`, "Activity affected"), scale(`${wave}_Psy_Q3b`, "Difficulty doing activity", difficulty),
    scale(`${wave}_Psy_Q4`, "Wellbeing", wellbeing),
  ];
  if (wave === "t0") {
    psychlops.splice(2, 0, scale("t0_Psy_Q1c", "Duration of main worry", duration));
    psychlops.splice(5, 0, scale("t0_Psy_Q2c", "Duration of second worry", duration));
    psychlops.push(field("t0_Psy_Q5", "Additional comments"));
  } else {
    psychlops.push(scale("t1_Psy_Q5", "How student feels after programme", wellbeing));
    psychlops.push(field("t1_Psy_Q6", "Is there anything else you would like to share?"));
  }
  sections.push({ title: "PSYCHLOPS Teen", fields: psychlops });
  return sections;
}
