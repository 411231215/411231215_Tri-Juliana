const express = require("express");
const router = express.Router();

router.get("/register", (req, res) => {
  res.send("REGISTER ROUTE BERHASIL");
});

module.exports = router;
