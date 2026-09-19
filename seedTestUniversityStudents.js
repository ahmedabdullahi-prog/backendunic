import mongoose from "mongoose";
import Roadmap from "./model/Roadmap.js"; // Adjust this path if your model is in a different folder

// 1. Connect to your MongoDB database
await mongoose.connect("mongodb://localhost:27017/E-LibraryTimeReservation");

const authorId = "6a4a11140c3910982ab896d1"; // Your teacher/admin _id

// Helper function to easily generate unique topic and resource IDs
let counter = 1000;
const makeId = (prefix) => {
  counter++;
  return `${prefix}_${counter.toString(36)}`;
};

async function seedDatabase() {
  try {
    // 2. Clear out any existing roadmaps to avoid duplicate data
    console.log("🧹 Cleaning old roadmaps...");
    await Roadmap.deleteMany({});

    // 3. Define the Three Roadmaps based on your conversations
    const roadmapsData = [
      {
        title: "Zero to Hero IT Support Roadmap",
        description: "A complete step-by-step roadmap for absolute beginners to break into the Information Technology industry, build foundational skills, and select an advanced specialty track.",
        author: authorId,
        icon: "💻",
        tags: ["IT", "Help Desk", "Tech Basics", "Networking"],
        visibility: "public",
        topics: [
          {
            topicId: makeId("it"),
            title: "Stage 1: Digital Literacy (Months 1–2)",
            description: "Learn how computers work, how to manage files, use web browsers safely, and master basic typing skills.",
            order: 0,
            resources: [
              { resourceId: makeId("res"), title: "Typing Practice on TypingClub", type: "link", url: "https://typingclub.com" },
              { resourceId: makeId("res"), title: "Computer Basics for Beginners", type: "video", url: "https://youtube.com" }
            ]
          },
          {
            topicId: makeId("it"),
            title: "Stage 2: IT Foundations (Months 3–6)",
            description: "Understand core computer parts (RAM, CPU), basic internet networking (IP addresses, Wi-Fi), and simple security concepts.",
            order: 1,
            resources: [
              { resourceId: makeId("res"), title: "Professor Messer's Free CompTIA A+ Course", type: "course", url: "https://youtube.com" }
            ]
          },
          {
            topicId: makeId("it"),
            title: "Stage 3: Landing Your First Job (Months 6–12)",
            description: "Study for and pass your CompTIA A+ exam, build friendly communication skills, and apply for entry-level Help Desk jobs.",
            order: 2,
            resources: [
              { resourceId: makeId("res"), title: "CompTIA A+ Official Exam Information", type: "docs", url: "https://comptia.org" }
            ]
          },
          {
            topicId: makeId("it"),
            title: "Stage 4: Picking an Advanced Specialty (Years 2+)",
            description: "Graduate from the help desk by specializing in Cyber Security, Network Engineering, Cloud Architecture, or System Administration.",
            order: 3,
            resources: [
              { resourceId: makeId("res"), title: "NinjaOne IT Planning Guide", type: "article", url: "https://ninjaone.com" }
            ]
          }
        ]
      },
      {
        title: "Zero to Islamic Scholar Roadmap",
        description: "A lifelong study blueprint inspired by great teachers like Imam al-Bukhari. Starts with daily prayer basics and moves all the way up to advanced Hadith validation.",
        author: authorId,
        icon: "🕌",
        tags: ["Islam", "Arabic", "Hadith", "Quran"],
        visibility: "public",
        topics: [
          {
            topicId: makeId("isl"),
            title: "Stage 1: The Essentials (Months 1–6)",
            description: "Master the 6 pillars of faith, learn how to perform wudu (washing), learn to physically pray the 5 daily prayers, and memorize Surah Al-Fatiha.",
            order: 0,
            resources: [
              { resourceId: makeId("res"), title: "Step-by-Step Guide to Prayer (Salah)", type: "video", url: "https://youtube.com" }
            ]
          },
          {
            topicId: makeId("isl"),
            title: "Stage 2: Building Foundations & Arabic (Years 1–3)",
            description: "Learn to read, write, and speak Classical Arabic (Fusha), study pronunciation rules (Tajweed), and begin memorizing the entire Quran.",
            order: 1,
            resources: [
              { resourceId: makeId("res"), title: "Arabic Alphabet Basics", type: "book", url: "https://example.com" }
            ]
          },
          {
            topicId: makeId("isl"),
            title: "Stage 3: Becoming a Serious Student of Knowledge (Years 3–7)",
            description: "Enroll in deep Islamic studies. Study Islamic Law (Fiqh), Quran explanation (Tafseer), and begin memorizing foundational Hadith chains like Imam An-Nawawi's 40 Hadith.",
            order: 2,
            resources: [
              { resourceId: makeId("res"), title: "Introduction to Hadith Sciences", type: "course", url: "https://example.com" }
            ]
          },
          {
            topicId: makeId("isl"),
            title: "Stage 4: Advanced Specialization & Teaching (Years 7+)",
            description: "Earn official teaching credentials (Ijazah) directly from scholars and begin writing, lecturing, and answering community questions.",
            order: 3,
            resources: [
              { resourceId: makeId("res"), title: "The Life and Methodology of Imam al-Bukhari", type: "article", url: "https://example.com" }
            ]
          }
        ]
      },
      {
        title: "Zero to Hero Software Engineering Roadmap",
        description: "Learn how to speak to computers, build visible web applications, master professional databases, and design massive backend software systems.",
        author: authorId,
        icon: "🛠️",
        tags: ["Coding", "Software Engineering", "Python", "JavaScript"],
        visibility: "public",
        topics: [
          {
            topicId: makeId("swe"),
            title: "Stage 1: The Coding Basics (Months 1–3)",
            description: "Learn Python because it uses simple language. Master basic code blocks like variables, loops, and logic functions.",
            order: 0,
            resources: [
              { resourceId: makeId("res"), title: "Python for Absolute Beginners", type: "video", url: "https://youtube.com" },
              { resourceId: makeId("res"), title: "Interactive Coding Puzzles on Replit", type: "link", url: "https://replit.com" }
            ]
          },
          {
            topicId: makeId("swe"),
            title: "Stage 2: Web Fundamentals & Building Projects (Months 4–7)",
            description: "Learn HTML, CSS, and interactive JavaScript. Build small real-world apps like a calculator, a personal website portfolio, and a digital to-do list.",
            order: 1,
            resources: [
              { resourceId: makeId("res"), title: "Asana Project Roadmap Board Setup", type: "link", url: "https://asana.com" }
            ]
          },
          {
            topicId: makeId("swe"),
            title: "Stage 3: Intermediate & Professional Skills (Months 8–12)",
            description: "Pick your path (Frontend, Backend, or Full-Stack). Learn databases using SQL or MongoDB, and build a massive clone project like a mini Twitter/X app.",
            order: 2,
            resources: [
              { resourceId: makeId("res"), title: "Interactive Developer Pathways", type: "link", url: "https://roadmap.sh" }
            ]
          },
          {
            topicId: makeId("swe"),
            title: "Stage 4: Advanced Systems & Big Architecture (Years 2+)",
            description: "Master Data Structures and Algorithms (DSA) to pass tough engineering interviews. Learn System Design to host apps built for millions of simultaneous users.",
            order: 3,
            resources: [
              { resourceId: makeId("res"), title: "System Design Frameworks Guide", type: "docs", url: "https://example.com" }
            ]
          }
        ]
      }
    ];

    // 4. Insert data into MongoDB
    console.log("🌱 Injecting 3 comprehensive roadmaps into database...");
    await Roadmap.insertMany(roadmapsData);

    console.log("✅ Database successfully seeded!");
  } catch (error) {
    console.error("❌ Seeding failed with error:", error);
  } finally {
    // 5. Always close your connection when done
    await mongoose.disconnect();
    console.log("🔌 Disconnected from MongoDB safely.");
  }
}

// Run the script
seedDatabase();
