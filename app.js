const session = require("express-session");
const express = require("express");
const path = require("path");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const fs = require("fs");
const multer = require("multer");
const XLSX = require("xlsx");
const { Parser } = require("json2csv");
const PDFDocument = require("pdfkit");

const db = require("./config/db");

const app = express();

function verifyToken(req, res, next) {
  const token = req.session.token;

  if (!token) {
    return res.redirect("/login");
  }

  jwt.verify(token, "secretjwt", (err, decoded) => {
    if (err) {
      return res.redirect("/login");
    }

    req.user = decoded;

    next();
  });
}

function isAdmin(req, res, next) {
  if (req.session.user.role !== "Admin") {
    return res.send("Access Denied");
  }

  next();
}
// middleware
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

//konfigurasi multer
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, "uploads/");
  },

  filename: (req, file, cb) => {
    cb(null, Date.now() + "-" + file.originalname);
  },
});

const upload = multer({ storage });

// session
app.use(
  session({
    secret: "secretkey",
    resave: false,
    saveUninitialized: true,
  }),
);

// setting ejs
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// ==========================================
// HOME
// ==========================================

app.get("/", (req, res) => {
  res.send("HOME BERHASIL");
});

// ==========================================
// REGISTER
// ==========================================

app.get("/register", (req, res) => {
  res.render("auth/register");
});

app.post("/register", async (req, res) => {
  try {
    const { username, email, password, role } = req.body;

    const hashedPassword = await bcrypt.hash(password, 10);

    const sql = `
      INSERT INTO users
      (
        username,
        email,
        password,
        role,
        status
      )
      VALUES (?, ?, ?, ?, ?)
    `;

    db.query(
      sql,
      [username, email, hashedPassword, role, "Active"],
      (err, result) => {
        if (err) {
          console.log(err);

          return res.send("Register gagal");
        }

        res.redirect("/login");
      },
    );
  } catch (error) {
    console.log(error);

    res.send("Terjadi error");
  }
});

// ==========================================
// LOGIN
// ==========================================

app.get("/login", (req, res) => {
  res.render("auth/login");
});

app.post("/login", (req, res) => {
  const { email, password, captcha } = req.body;

  // CAPTCHA
  if (captcha !== "12") {
    return res.send("Captcha salah");
  }

  const sql = `
    SELECT * FROM users
    WHERE email = ?
  `;

  db.query(sql, [email], async (err, results) => {
    if (err) {
      console.log(err);
      return res.send("Error");
    }

    if (results.length === 0) {
      return res.send("Email tidak ditemukan");
    }

    const user = results[0];

    // STATUS CHECK
    if (user.status === "Inactive") {
      return res.send("Akun inactive");
    }

    const match = await bcrypt.compare(password, user.password);

    if (!match) {
      return res.send("Password salah");
    }

    // UPDATE LAST LOGIN
    const updateLastLogin = `
      UPDATE users
      SET last_login = NOW()
      WHERE id = ?
    `;

    db.query(updateLastLogin, [user.id]);

    // JWT
    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        role: user.role,
      },
      "secretjwt",
      {
        expiresIn: "1h",
      },
    );

    req.session.token = token;
    req.session.user = user;

    res.redirect("/dashboard");
  });
});

// ==========================================
// DASHBOARD
// ==========================================
app.get("/dashboard", verifyToken, (req, res) => {
  if (!req.session.user) {
    return res.redirect("/login");
  }

  const totalEmployeeSql = "SELECT COUNT(*) as totalEmployee FROM employees";

  const totalDivisionSql =
    "SELECT COUNT(DISTINCT division) as totalDivision FROM employees";

  const totalUserSql = "SELECT COUNT(*) as totalUser FROM users";

  const totalActiveSql =
    "SELECT COUNT(*) as totalActive FROM employees WHERE employment_status = 'Active'";

  db.query(totalEmployeeSql, (err, employeeResult) => {
    if (err) {
      console.log(err);
      return res.send("Error");
    }

    db.query(totalDivisionSql, (err, divisionResult) => {
      if (err) {
        console.log(err);
        return res.send("Error");
      }

      db.query(totalUserSql, (err, userResult) => {
        if (err) {
          console.log(err);
          return res.send("Error");
        }

        db.query(totalActiveSql, (err, activeResult) => {
          if (err) {
            console.log(err);
            return res.send("Error");
          }

          res.render("dashboard", {
            user: req.session.user,

            totalEmployee: employeeResult[0].totalEmployee,

            totalDivision: divisionResult[0].totalDivision,

            totalUser: userResult[0].totalUser,

            totalActive: activeResult[0].totalActive,
          });
        });
      });
    });
  });
});

// ==========================================
// LOGOUT
// ==========================================

app.get("/logout", (req, res) => {
  req.session.destroy(() => {
    res.redirect("/login");
  });
});

// ==========================================
// EMPLOYEE LIST + SEARCH + PAGINATION
// ==========================================

app.get("/employee", verifyToken, (req, res) => {
  const search = req.query.search || "";

  const page = parseInt(req.query.page) || 1;

  const limit = 5;

  const offset = (page - 1) * limit;

  const keyword = `%${search}%`;

  const countSql = `
    SELECT COUNT(*) as total
    FROM employees
    WHERE
      full_name LIKE ?
      OR email LIKE ?
      OR division LIKE ?
      OR employment_status LIKE ?
  `;

  db.query(
    countSql,
    [keyword, keyword, keyword, keyword],
    (err, countResult) => {
      if (err) {
        console.log(err);
        return res.send("Error");
      }

      const totalData = countResult[0].total;

      const totalPages = Math.ceil(totalData / limit);

      const sql = `
        SELECT * FROM employees
        WHERE
          full_name LIKE ?
          OR email LIKE ?
          OR division LIKE ?
          OR employment_status LIKE ?
        LIMIT ? OFFSET ?
      `;

      db.query(
        sql,
        [keyword, keyword, keyword, keyword, limit, offset],
        (err, results) => {
          if (err) {
            console.log(err);
            return res.send("Error");
          }

          res.render("employee/index", {
            employees: results,
            search,
            currentPage: page,
            totalPages,
            user: req.session.user,
          });
        },
      );
    },
  );
});

// ==========================================
// CREATE EMPLOYEE
// ==========================================

app.get("/employee/create", verifyToken, (req, res) => {
  if (!req.session.user) {
    return res.redirect("/login");
  }

  res.render("employee/create");
});

app.post("/employee/store", verifyToken, isAdmin, (req, res) => {
  const {
    employee_code,
    full_name,
    gender,
    birth_date,
    email,
    phone_number,
    address,
    city,
    province,
    postal_code,
    division,
    position,
    salary,
    join_date,
    employment_status,
    emergency_contact,
    emergency_phone,
    education,
    marital_status,
  } = req.body;

  const sql = `
    INSERT INTO employees
    (
      employee_code,
      full_name,
      gender,
      birth_date,
      email,
      phone_number,
      address,
      city,
      province,
      postal_code,
      division,
      position,
      salary,
      join_date,
      employment_status,
      profile_photo,
      emergency_contact,
      emergency_phone,
      education,
      marital_status
    )

    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  db.query(
    sql,
    [
      employee_code,
      full_name,
      gender,
      birth_date,
      email,
      phone_number,
      address,
      city,
      province,
      postal_code,
      division,
      position,
      salary,
      join_date,
      employment_status,
      "default.png",
      emergency_contact,
      emergency_phone,
      education,
      marital_status,
    ],
    (err, result) => {
      if (err) {
        console.log(err);

        return res.send("Gagal tambah employee");
      }

      res.redirect("/employee");
    },
  );
});

// ==========================================
// EDIT EMPLOYEE
// ==========================================

app.get("/employee/edit/:id", verifyToken, isAdmin, (req, res) => {
  const id = req.params.id;

  const sql = `
      SELECT * FROM employees
      WHERE id = ?
    `;

  db.query(sql, [id], (err, results) => {
    if (err) {
      console.log(err);
      return res.send("Error");
    }

    res.render("employee/edit", {
      employee: results[0],
    });
  });
});

app.post("/employee/update/:id", verifyToken, isAdmin, (req, res) => {
  const id = req.params.id;

  const {
    employee_code,
    full_name,
    gender,
    birth_date,
    email,
    phone_number,
    address,
    city,
    province,
    postal_code,
    division,
    position,
    salary,
    join_date,
    employment_status,
    emergency_contact,
    emergency_phone,
    education,
    marital_status,
  } = req.body;

  const sql = `
    UPDATE employees

    SET

      employee_code = ?,
      full_name = ?,
      gender = ?,
      birth_date = ?,
      email = ?,
      phone_number = ?,
      address = ?,
      city = ?,
      province = ?,
      postal_code = ?,
      division = ?,
      position = ?,
      salary = ?,
      join_date = ?,
      employment_status = ?,
      emergency_contact = ?,
      emergency_phone = ?,
      education = ?,
      marital_status = ?

    WHERE id = ?
  `;

  db.query(
    sql,
    [
      employee_code,
      full_name,
      gender,
      birth_date,
      email,
      phone_number,
      address,
      city,
      province,
      postal_code,
      division,
      position,
      salary,
      join_date,
      employment_status,
      emergency_contact,
      emergency_phone,
      education,
      marital_status,
      id,
    ],
    (err, result) => {
      if (err) {
        console.log(err);

        return res.send("Update gagal");
      }

      res.redirect("/employee");
    },
  );
});

// ==========================================
// DETAIL EMPLOYEE
// ==========================================

app.get("/employee/detail/:id", verifyToken, (req, res) => {
  const id = req.params.id;

  const sql = `
    SELECT * FROM employees
    WHERE id = ?
  `;

  db.query(sql, [id], (err, results) => {
    if (err) {
      console.log(err);
      return res.send("Error");
    }

    res.render("employee/detail", {
      employee: results[0],
    });
  });
});

// ==========================================
// DELETE EMPLOYEE
// ==========================================

app.get("/employee/delete/:id", verifyToken, isAdmin, (req, res) => {
  const id = req.params.id;

  const sql = `
      DELETE FROM employees
      WHERE id = ?
    `;

  db.query(sql, [id], (err, result) => {
    if (err) {
      console.log(err);
      return res.send("Delete gagal");
    }

    res.redirect("/employee");
  });
});

// ==========================================
// UPLOAD EXCEL / CSV
// ==========================================

app.get("/upload", verifyToken, (req, res) => {
  fs.readdir("uploads", (err, files) => {
    if (err) {
      console.log(err);
      return res.send("Error");
    }

    res.render("upload/index", {
      files,
    });
  });
});

app.post("/upload", verifyToken, upload.single("file"), (req, res) => {
  res.redirect("/upload");
});

// ==========================================
// DELETE FILE
// ==========================================

app.get("/upload/delete/:name", verifyToken, (req, res) => {
  const filePath = path.join(__dirname, "uploads", req.params.name);

  fs.unlink(filePath, (err) => {
    if (err) {
      console.log(err);
      return res.send("Gagal delete file");
    }

    res.redirect("/upload");
  });
});

// ==========================================
// EXPORT EXCEL
// ==========================================

app.get("/export/excel", verifyToken, (req, res) => {
  const sql = "SELECT * FROM employees";

  db.query(sql, (err, results) => {
    if (err) {
      console.log(err);
      return res.send("Error");
    }

    const workbook = XLSX.utils.book_new();

    const worksheet = XLSX.utils.json_to_sheet(results);

    XLSX.utils.book_append_sheet(workbook, worksheet, "Employees");

    const filePath = path.join(__dirname, "uploads", "employees.xlsx");

    XLSX.writeFile(workbook, filePath);

    res.download(filePath);
  });
});

// ==========================================
// EXPORT PDF
// ==========================================

app.get("/export/pdf", verifyToken, (req, res) => {
  const sql = "SELECT * FROM employees";

  db.query(sql, (err, results) => {
    if (err) {
      console.log(err);
      return res.send("Error");
    }

    const doc = new PDFDocument();

    const filePath = path.join(__dirname, "uploads", "employees.pdf");

    const stream = fs.createWriteStream(filePath);

    doc.pipe(stream);

    doc.fontSize(20).text("Employee Report", {
      align: "center",
    });

    doc.moveDown();

    results.forEach((employee) => {
      doc
        .fontSize(12)
        .text(
          `${employee.full_name} - ${employee.email} - ${employee.division}`,
        );
    });

    doc.end();

    stream.on("finish", () => {
      res.download(filePath);
    });
  });
});

// ==========================================
// FORGOT PASSWORD
// ==========================================

app.get("/forgot-password", (req, res) => {
  res.render("auth/forgot-password");
});

app.post("/forgot-password", async (req, res) => {
  const { email, new_password } = req.body;

  const hashedPassword = await bcrypt.hash(new_password, 10);

  const sql = `
    UPDATE users
    SET password = ?
    WHERE email = ?
  `;

  db.query(sql, [hashedPassword, email], (err, result) => {
    if (err) {
      console.log(err);
      return res.send("Error");
    }

    res.redirect("/login");
  });
});

// ==========================================
// SERVER
// ==========================================

app.listen(3000, () => {
  console.log("Server running on port 3000");
});
