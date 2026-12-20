export const GRADES = Array.from({ length: 12 }, (_, idx) => `Grade ${idx + 1}`);

export const LEARNING_AREAS = [
  'Mathematics',
  'English',
  'Kiswahili',
  'Integrated Science',
  'Science and Technology',
  'Social Studies',
  'Agriculture',
  'Creative Arts',
  'Religious Education',
  'Pre-Technical Studies',
  'Business Studies',
  'Computer Science',
] as const;

export const CATEGORIES = [
  'CBE Resource Notes',
  'Lesson Plans',
  'Schemes of Work',
  'Assignments & Homework',
  'Exams & Assessments',
  'Revision Materials',
  'CBC/CBE Curriculum Designs',
  'KJSEA Preparation',
  'Schemes & Records Templates',
  'Past Papers & Sample Questions',
  'Assessment Tools & Rubrics',
  'Report Writing Resources',
  'Teacher Professional Resources',
] as const;

export const MPESA_TYPES = ['Send Money', 'Buy Goods (Till)', 'Paybill'] as const;
export const TERMS = ['Term 1', 'Term 2', 'Term 3'] as const;
export const DURATIONS = ['30 minutes', '40 minutes', '60 minutes', '80 minutes'] as const;
export const STUDIO_TABS = ['Scheme of Work', 'Lesson Plan', 'Assignment', 'Assessment'] as const;

export interface CareerGroup {
  title: string;
  count: number;
  subjects: string[];
  careers: string[];
}

export interface CareerPathway {
  title: string;
  description: string;
  groups: CareerGroup[];
}

export const CAREER_PATHWAYS: CareerPathway[] = [
  {
    title: 'STEM',
    description: 'Science, Technology, Engineering and Mathematics.',
    groups: [
      {
        title: 'Pure Sciences',
        count: 4,
        subjects: ['Biology', 'Chemistry', 'General Science', 'Physics'],
        careers: [
          'Nurse',
          'Pharmacist',
          'Clinical Officer',
          'Research Scientist',
          'Chemist',
          'Biotechnologist',
          'Medical Doctor',
          'Biochemist',
          'Physicist',
          'Environmental Scientist',
          'Food Scientist',
          'Veterinarian',
          'Lab Technician',
        ],
      },
      {
        title: 'Technical Studies',
        count: 8,
        subjects: [
          'Aviation',
          'Building & Construction',
          'Electricity',
          'Marine & Fisheries',
          'Media Technology',
          'Metal Work',
          'Power Mechanics',
          'Wood Work',
        ],
        careers: [
          'Mechanical Engineer',
          'Electrician',
          'Civil Engineer',
          'Pilot',
          'Aerospace Engineer',
          'Air Traffic Controller',
          'Aviation Technician',
          'Architect',
          'Electrical Engineer',
          'Automotive Technician',
          'Quantity Surveyor',
          'Marine Biologist',
          'Fisheries Officer',
          'Naval Engineer',
          'Oceanographer',
          'Media Producer',
          'Film Editor',
          'Welder',
          'Carpenter',
          'Solar Energy Specialist',
          'Plumber',
          'Driver',
        ],
      },
      {
        title: 'Applied Sciences',
        count: 3,
        subjects: ['Agriculture', 'Computer Studies', 'Home Science'],
        careers: [
          'Software Developer',
          'Data Scientist',
          'Cybersecurity Analyst',
          'Network Engineer',
          'Agronomist',
          'Agricultural Extension Officer',
          'Dietitian',
          'Hotel Manager',
          'Web Developer',
          'App Developer',
          'Chef',
          'Tailor',
          'Hairdresser & Barber',
          'Waiter',
          'Caterer',
          'Housekeeper',
        ],
      },
    ],
  },
  {
    title: 'Social Sciences',
    description: 'Humanities, business and social studies.',
    groups: [
      {
        title: 'Languages & Literature',
        count: 8,
        subjects: [
          'Arabic',
          'Fasihi ya Kiswahili',
          'French',
          'German',
          'Indigenous Language',
          'Literature in English',
          'Mandarin Chinese',
          'Sign Language',
        ],
        careers: [
          'Journalist',
          'Writer',
          'Translator',
          'Communication Officer',
          'Author',
          'Editor',
          'Publisher',
          'Copywriter',
          'Content Creator',
          'Interpreter',
          'Speechwriter',
          'Foreign Correspondent',
          'Language Teacher',
          'Tourism Guide',
          'Sign Language Interpreter',
        ],
      },
      {
        title: 'Humanities & Business Studies',
        count: 6,
        subjects: [
          'Business Studies',
          'Christian Religious Education',
          'Geography',
          'Hindu Religious Education',
          'History & Citizenship',
          'Islamic Religious Education',
        ],
        careers: [
          'Accountant',
          'Entrepreneur',
          'Banker',
          'Economist',
          'Lawyer',
          'Diplomat',
          'Public Administrator',
          'Teacher',
          'Counsellor',
          'Community Development Officer',
          'Historian',
          'Policy Analyst',
          'Urban Planner',
          'Environmental Manager',
          'GIS Analyst',
          'Museum Curator',
          'Archivist',
          'Marketing Manager',
          'Financial Analyst',
          'Business Consultant',
          'Bank Manager',
          'Human Resource Officer',
          'Procurement Officer',
          'Chaplain',
          'Social Worker',
          'Soldier (Defence Forces)',
          'Firefighter',
          'Prison Officer',
          'Immigration Officer',
          'Customs Officer',
          'Real Estate Agent',
          'Police Officer',
        ],
      },
    ],
  },
  {
    title: 'Arts and Sports Science',
    description: 'Creative arts, performing arts and sports.',
    groups: [
      {
        title: 'Arts',
        count: 3,
        subjects: ['Fine Arts', 'Music & Dance', 'Theatre & Film'],
        careers: [
          'Performing Artist',
          'Music Teacher',
          'Sound Engineer',
          'Music Producer',
          'Voice Coach',
          'Graphic Designer',
          'Illustrator',
          'Animator',
          'Interior Designer',
          'Actor',
          'Film Producer',
          'Scriptwriter',
          'Artist',
          'Musician',
          'Film Director',
          'Theatre Artist',
          'Choreographer',
          'Fashion Designer',
          'Art Teacher',
          'Curator',
          'Photographer',
          'Multimedia Designer',
        ],
      },
      {
        title: 'Sports Science',
        count: 1,
        subjects: ['Sports & Recreation'],
        careers: [
          'Sports Manager',
          'Coach',
          'Physiotherapist',
          'Fitness Trainer',
          'Professional Athlete',
          'Recreation Officer',
          'Physical Education Teacher',
          'Sports Scientist',
          'Sports Nutritionist',
          'Sports Psychologist',
        ],
      },
    ],
  },
];

export const LIMITS = {
  gradePattern: /^Grade (1[0-2]|[1-9])$/,
  resourceTitleMin: 2,
  resourceTitleMax: 160,
  resourceDescMax: 1000,
  resourceCategoryMax: 80,
  resourceLearningAreaMax: 100,
  resourceFileNameMax: 200,
  fileExternalUrlMax: 500,
  fileBase64Max: 700000,
  customerNameMax: 120,
  paymentPhoneMin: 7,
  paymentPhoneMax: 25,
  paymentRefMin: 6,
  paymentRefMax: 40,
  settingsPhoneMax: 40,
  settingsAccountMax: 60,
  settingsPayeeMax: 120,
  settingsInstructionsMax: 500,
  contentShortMax: 120,
  contentTitleMax: 140,
  contentMediumMax: 200,
  contentTaglineMax: 300,
  contentBodyMax: 400,
  contentHeroMax: 500,
  contentBioMax: 1000,
} as const;

export function clampText(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

export function normalizeMpesaCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, LIMITS.paymentRefMax);
}

export function isValidGradeValue(grade: string): boolean {
  return LIMITS.gradePattern.test(grade);
}

export function isValidHttpsUrl(url: string): boolean {
  if (!url.trim()) return true;
  return /^https:\/\/.+/.test(url.trim()) && url.trim().length <= LIMITS.fileExternalUrlMax;
}

export function normalizeKenyanPhone(input: string): string | null {
  const digits = input.replace(/[^0-9]/g, '');
  let normalized = '';
  if (digits.startsWith('254') && digits.length === 12) {
    normalized = digits;
  } else if ((digits.startsWith('07') || digits.startsWith('01')) && digits.length === 10) {
    normalized = `254${digits.slice(1)}`;
  } else if ((digits.startsWith('7') || digits.startsWith('1')) && digits.length === 9) {
    normalized = `254${digits}`;
  }
  return /^254[17]\d{8}$/.test(normalized) ? normalized : null;
}
