// seedRoadmaps.js — Run: npm run seed:roadmaps
import mongoose from "mongoose";
import dotenv from "dotenv";
import Roadmap from "./model/Roadmap.js";
import User from "./model/User.js";

dotenv.config();

const MONGO_URI =
  process.env.DATABASEURL ||
  "mongodb://localhost:27017/E-LibraryTimeReservation";

const DEMO_ROADMAPS = [
  {
    icon: "🔬",
    title: "Computer Science — Full Track",
    description:
      "A complete academic path from programming fundamentals to graduation project. Built for CS students who want structure and clarity each semester.",
    department: "Computer Science",
    semesterTag: "All",
    tags: ["science", "computer-science", "uniso"],
    steps: [
      { title: "Programming Fundamentals", description: "Learn Python/C, variables, loops, functions, and problem-solving.", order: 0 },
      { title: "Data Structures & Algorithms", description: "Arrays, linked lists, trees, sorting, and Big-O analysis.", order: 1 },
      { title: "Database Systems", description: "SQL, normalization, MongoDB, and data modeling.", order: 2 },
      { title: "Operating Systems", description: "Processes, memory, file systems, and concurrency basics.", order: 3 },
      { title: "Graduation Project", description: "Research, proposal, implementation, and final presentation.", order: 4 },
    ],
  },
  {
    icon: "💻",
    title: "Software Engineering Career Path",
    description:
      "Industry-ready roadmap: from clean code to system design, DevOps, and team delivery. Ideal for students targeting product companies and startups.",
    department: "Software Engineering",
    semesterTag: "S4–S6",
    tags: ["software-engineering", "career", "industry"],
    steps: [
      { title: "Git & Clean Code", description: "Version control, naming, SOLID principles, and code reviews.", order: 0 },
      { title: "Web Stack (React + Node)", description: "REST APIs, authentication, state management, and deployment.", order: 1 },
      { title: "Testing & CI/CD", description: "Unit tests, integration tests, GitHub Actions, and quality gates.", order: 2 },
      { title: "System Design Basics", description: "Scalability, caching, load balancing, and microservices intro.", order: 3 },
      { title: "Portfolio & Internship", description: "Build 2–3 projects, contribute to open source, prepare interviews.", order: 4 },
    ],
  },
  {
    icon: "🛡️",
    title: "Cyber Security Specialist Track",
    description:
      "Defensive and offensive security fundamentals for students who want to protect systems, networks, and data in the real world.",
    department: "Information Security",
    semesterTag: "S5–S7",
    tags: ["cyber-security", "security", "networking"],
    steps: [
      { title: "Networking & Linux", description: "TCP/IP, DNS, firewalls, and command-line proficiency on Linux.", order: 0 },
      { title: "Cryptography Essentials", description: "Hashing, encryption, TLS, and digital certificates.", order: 1 },
      { title: "Web Application Security", description: "OWASP Top 10, XSS, SQL injection, and secure coding.", order: 2 },
      { title: "Penetration Testing Intro", description: "Reconnaissance, scanning, exploitation in lab environments.", order: 3 },
      { title: "SOC & Incident Response", description: "Logging, SIEM basics, threat detection, and incident playbooks.", order: 4 },
    ],
  },
];

const seed = async () => {
  try {
    await mongoose.connect(MONGO_URI);
    console.log("Connected:", MONGO_URI);

    let author =
      (await User.findOne({ role: "teacher" })) ||
      (await User.findOne({ role: "admin" })) ||
      (await User.findOne());

    if (!author) {
      console.error("No users found. Create a teacher/admin user first.");
      process.exit(1);
    }

    console.log(`Author: ${author.name ?? author.email}`);

    for (const r of DEMO_ROADMAPS) {
      const exists = await Roadmap.findOne({ title: r.title });
      if (exists) {
        console.log(`  skip: "${r.title}"`);
        continue;
      }
      await Roadmap.create({ ...r, author: author._id });
      console.log(`  created: ${r.icon} "${r.title}"`);
    }

    console.log(`Total roadmaps: ${await Roadmap.countDocuments()}`);
    await mongoose.disconnect();
  } catch (err) {
    console.error("Seed failed:", err.message);
    process.exit(1);
  }
};

seed();
