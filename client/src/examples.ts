// One-click real-world example tasks ("use cases"). Each one runs through
// the full orchestration pipeline exactly like a typed task — the example
// only pre-fills the task text, the context the agents may use, and (for the
// student example) a sample dataset the Data Agent computes real statistics
// from. Everything is editable before running. All examples are generic.

export type ExampleIcon =
  | "chart"
  | "cart"
  | "plane"
  | "megaphone"
  | "wallet"
  | "book"
  | "store"
  | "receipt"
  | "pulse";

export type Example = {
  key: string;
  label: string;
  blurb: string;
  icon: ExampleIcon;
  taskText: string;
  contextText: string;
  datasetCsv: string | null;
  datasetName: string | null;
};

export const SAMPLE_CSV = `Student,Mathematics,Physics,Chemistry,English,Computer Science,Attendance
Aarav,78,65,70,82,88,92
Diya,92,88,95,90,94,98
Kabir,45,52,48,60,55,75
Meera,85,79,83,88,91,95
Arjun,62,58,66,70,74,84
Sana,71,69,74,76,80,89
Rohan,38,44,41,52,47,68
Ishita,88,91,86,93,89,97
Vikram,55,61,58,64,69,80
Ananya,95,93,97,96,98,99
Dev,67,72,64,71,68,86
Priya,81,77,80,85,87,93
Nikhil,49,43,52,58,61,72
Tara,74,81,77,79,83,90
Aditya,58,55,60,66,63,78
Kavya,90,85,92,89,95,96
Rahul,42,47,39,55,50,70
Naina,69,74,71,73,77,88`;

// One month of product-level sales for a small online store (November
// 2026). Revenue is exactly Units Sold × the product's listed price, so the
// Data Agent's computed totals are internally consistent.
export const SALES_CSV = `Product,Category,Units Sold,Revenue,Ad Spend,Rating
Wireless Earbuds,Electronics,64,95936,8400,4.5
Bluetooth Speaker,Electronics,41,90159,7600,4.4
Cotton T-Shirt,Fashion,120,59880,3200,4.2
Running Shoes,Fashion,37,66563,5900,4.6
Stainless Bottle 1L,Home & Kitchen,88,57112,2400,4.7
LED Desk Lamp,Home & Kitchen,52,46748,3100,4.3
Yoga Mat,Fitness,73,58327,2800,4.6
Resistance Bands Set,Fitness,95,52155,2100,4.4
Face Serum 30ml,Beauty,58,40542,4600,4.1
Herbal Shampoo 340ml,Beauty,81,28269,1500,4.3
Phone Stand,Electronics,110,43890,1800,4.2
Notebook Pack of 3,Stationery,140,34860,900,4.8
Ballpoint Pens (10),Stationery,165,24585,600,4.5
Backpack 25L,Fashion,29,37671,3400,4.4
Ceramic Mug Set,Home & Kitchen,46,27554,1300,4.6
Dumbbell Pair 5kg,Fitness,33,36267,2600,4.7
Smart Watch Strap,Electronics,77,34573,1600,4.0
Sunglasses,Fashion,24,21576,2200,3.9
Hair Dryer,Beauty,31,49569,3900,4.3
Wall Clock,Home & Kitchen,26,19474,800,4.4
Water Filter Pitcher,Home & Kitchen,39,46761,3300,4.2
Skipping Rope,Fitness,84,25116,700,4.5
Lip Balm Pack,Beauty,132,26268,500,4.6
USB-C Cable 1.5m,Electronics,148,44252,1100,4.3`;

// One month of everyday spending for a household of four (November 2026):
// rent, weekly groceries, transport, utilities and the small stuff.
export const EXPENSES_CSV = `Date,Category,Amount
2026-11-01,Rent,18000
2026-11-02,Groceries,3250
2026-11-03,Transport,640
2026-11-03,Eating Out,890
2026-11-05,Utilities,2130
2026-11-06,Groceries,2875
2026-11-07,Health,850
2026-11-08,Transport,720
2026-11-09,Subscriptions,499
2026-11-10,Groceries,1980
2026-11-11,Education,2500
2026-11-12,Eating Out,1340
2026-11-13,Utilities,999
2026-11-14,Groceries,3410
2026-11-15,Transport,560
2026-11-16,Health,1200
2026-11-17,Shopping,2750
2026-11-18,Groceries,2245
2026-11-19,Subscriptions,199
2026-11-20,Eating Out,760
2026-11-21,Utilities,1450
2026-11-22,Groceries,3090
2026-11-23,Transport,810
2026-11-24,Shopping,1299
2026-11-25,Education,750
2026-11-26,Groceries,1760
2026-11-27,Health,430
2026-11-28,Eating Out,1520
2026-11-29,Transport,690
2026-11-30,Groceries,2680`;

// A beginner member's gym log: 20 sessions over about seven weeks
// (October-November 2026), weight trending slowly up on a gain plan.
export const FITNESS_CSV = `Date,Workout,Duration (min),Calories Burned,Weight (kg)
2026-10-05,Chest + Triceps,72,398,62.0
2026-10-06,Back + Biceps,68,376,62.0
2026-10-08,Legs,78,452,62.1
2026-10-09,Shoulders + Arms,63,331,62.2
2026-10-12,Chest + Triceps,75,415,62.3
2026-10-13,Back + Biceps,70,388,62.4
2026-10-15,Legs,80,466,62.4
2026-10-16,Shoulders + Arms,66,345,62.6
2026-10-19,Chest + Back,74,409,62.7
2026-10-20,Legs + Core,72,418,62.8
2026-10-22,Chest + Triceps,78,431,62.9
2026-10-23,Back + Biceps,72,394,63.0
2026-10-26,Legs,83,479,63.1
2026-10-27,Shoulders + Arms,68,357,63.2
2026-10-29,Chest + Back,76,424,63.3
2026-10-30,Legs + Core,74,429,63.4
2026-11-02,Chest + Triceps,80,445,63.5
2026-11-03,Back + Biceps,73,401,63.6
2026-11-05,Legs,84,486,63.8
2026-11-06,Shoulders + Arms,70,369,63.9`;

export const EXAMPLES: Example[] = [
  {
    key: "student-data",
    label: "Student performance report",
    blurb: "Dataset → real statistics → charts → report",
    icon: "chart",
    taskText:
      "Analyze the attached student performance dataset and prepare a short report with charts: subject-wise performance, who is doing well, where students are struggling, and what the class teacher should focus on next.",
    contextText:
      "Marks are out of 100 per subject; the last column is attendance %. Pass mark is 40. The attached dataset is a built-in sample class dataset — before running, you can view or edit it, download it as a CSV, or replace it with your own CSV or Excel file.",
    datasetCsv: SAMPLE_CSV,
    datasetName: "sample-class-performance.csv",
  },
  {
    key: "store-sales",
    label: "Online store sales analysis",
    blurb: "24 products · ready sales dataset → totals & actions",
    icon: "store",
    taskText:
      "Analyze the attached sales dataset from a small online store and prepare a short report: total revenue and units, which products and categories earn the most, whether the ad spend is paying off per product, and the three moves the store should make next month.",
    contextText:
      "All money figures are in ₹ for November 2026 (one month). Revenue in the dataset is units sold × the product's listed price. Ad spend is what each product's ads cost that month. The attached dataset is a built-in sample — you can view or edit it, download it as a CSV, or replace it with your own CSV or Excel file before running.",
    datasetCsv: SALES_CSV,
    datasetName: "sample-store-sales.csv",
  },
  {
    key: "household-expenses",
    label: "Household budget analysis",
    blurb: "30 spends · ready budget dataset → where money goes",
    icon: "receipt",
    taskText:
      "Analyze the attached month of household expenses and prepare a short report: the total spend, how it splits across categories, the biggest single spends, and a realistic plan to cut about 10% next month without touching essentials.",
    contextText:
      "All amounts are in ₹, November 2026, household of four. Rent is fixed and cannot be cut; groceries are essentials but the amounts can be trimmed. The attached dataset is a built-in sample — you can view or edit it, download it as a CSV, or replace it with your own CSV or Excel file before running.",
    datasetCsv: EXPENSES_CSV,
    datasetName: "sample-household-expenses.csv",
  },
  {
    key: "fitness-log",
    label: "Fitness progress report",
    blurb: "20 sessions · ready training log → progress check",
    icon: "pulse",
    taskText:
      "Analyze the attached gym training log and prepare a short progress report: how consistent the training was, how weight and session effort trended over the weeks, which workout type is progressing best, and what to adjust for the next month.",
    contextText:
      "The log covers one beginner member's sessions over about seven weeks (October-November 2026); the goal is slow, steady weight gain (muscle), so weight trending up is good. Calories are the watch/app estimate per session. The attached dataset is a built-in sample — you can view or edit it, download it as a CSV, or replace it with your own CSV or Excel file before running.",
    datasetCsv: FITNESS_CSV,
    datasetName: "sample-fitness-log.csv",
  },
  {
    key: "weekly-shopping",
    label: "Weekly shopping list",
    blurb: "7 days of everyday groceries, costed",
    icon: "cart",
    taskText:
      "Plan a weekly shopping list for one person cooking simple home meals: quantities for 7 days, grouped sensibly for one shopping trip, an estimated cost split, and a note on what to buy in bulk versus fresh.",
    contextText:
      "One person, cooking at home. Typical week: rice and dal most days, eggs or paneer a few times, seasonal vegetables, milk and curd daily, fruit for snacks. Keep the total modest and prefer store-brand staples where quality is the same.",
    datasetCsv: null,
    datasetName: null,
  },
  {
    key: "weekend-trip",
    label: "Weekend trip plan",
    blurb: "2-day itinerary with a costed budget split",
    icon: "plane",
    taskText:
      "Plan a relaxed 2-day weekend trip for two people: a day-by-day itinerary with timings, how to get around locally, where the money goes, and a small script or table that works out the total cost per person.",
    contextText:
      "Two travellers, one weekend (Saturday morning to Sunday evening). They like heritage sights, local food and one slow evening; they dislike rushing between many spots. Mid-range comfort: clean hotel, auto-rickshaws and walking locally, one nicer dinner. Research current typical prices and opening hours from the web and cite them.",
    datasetCsv: null,
    datasetName: null,
  },
  {
    key: "social-media-week",
    label: "Social media week plan",
    blurb: "7 days of posts for a small local business",
    icon: "megaphone",
    taskText:
      "Create a one-week social media content plan for a small neighbourhood bakery: a post idea for each of the 7 days with format, caption draft and posting time, plus a simple posting tracker the owner can reuse every week.",
    contextText:
      "Small bakery, one owner posting from a phone, no ad budget. Sells sourdough, cakes to order and weekend specials. Audience is local families. Tone friendly, never salesy-shouty. Best posting windows are mornings and early evenings.",
    datasetCsv: null,
    datasetName: null,
  },
  {
    key: "business-budget",
    label: "Small business budget",
    blurb: "Monthly costs, break-even and pricing check",
    icon: "wallet",
    taskText:
      "Build a monthly budget for a small home-based tiffin service: list the recurring costs, work out the break-even number of tiffins per day, and check whether the planned price per tiffin leaves a healthy margin. Include a small calculator script for the break-even point.",
    contextText:
      "Home-based tiffin service, one cook plus a part-time delivery helper. Planned price ₹120 per tiffin, weekdays only (about 22 days a month). Costs to consider: groceries, gas, packaging, delivery fuel, helper pay, and a small amount for replacements and repairs. Research typical current prices where needed and cite sources.",
    datasetCsv: null,
    datasetName: null,
  },
  {
    key: "exam-revision",
    label: "Exam revision plan",
    blurb: "Topic weights → day-by-day revision schedule",
    icon: "book",
    taskText:
      "Make a 10-day revision plan for a Class 10 science exam: weight the chapters by how much they matter, schedule them day by day with practice and mock-test slots, and finish with the three things to do in the last 48 hours.",
    contextText:
      "Class 10 science, 10 days available, about 3 focused hours a day. Chapters: Chemical Reactions, Acids Bases and Salts, Metals and Non-metals, Life Processes, Electricity, Light, and Heredity. The student is weakest in numericals (Electricity, Light) and strongest in Life Processes.",
    datasetCsv: null,
    datasetName: null,
  },
];
