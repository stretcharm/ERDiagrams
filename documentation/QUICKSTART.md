# Quick Start Guide - ER Diagram Viewer

Get up and running with the ER Diagram Viewer in under 5 minutes!

## 🚀 Getting Started

### Option 1: Direct Browser Access (Easiest)

1. **Open the file**:
    - Simply double-click `index.html` to open it in your browser
    - No installation or build step required!

2. **Load Sample Data**:
    - Click the **"Sample"** button in the header
    - Click **"Load Sample"** to see an example diagram

3. **You're done!** 🎉

### Option 2: Local Server (Recommended)

If you have Python installed:

```bash
# Navigate to the project directory
cd ERDiagrams

# Start a local server
python -m http.server 8000

# Open http://localhost:8000 in your browser
```

Or with Node.js:

```bash
npx http-server -p 8000 -o
```

## 📝 Create Your First Diagram

### Step 1: Write Your YAML Schema

Create a simple schema like this:

```yaml
tables:
    users:
        description: 'User accounts'
        columns:
            - name: id
              type: INTEGER
              primary_key: true
            - name: email
              type: VARCHAR(255)
              unique: true
            - name: username
              type: VARCHAR(50)

    posts:
        description: 'User blog posts'
        columns:
            - name: id
              type: INTEGER
              primary_key: true
            - name: user_id
              type: INTEGER
              foreign_key:
                  table: users
                  column: id
                  cardinality: 'many-to-one'
            - name: title
              type: VARCHAR(255)
            - name: content
              type: TEXT
```

### Step 2: Load Your Schema

1. Click **"Load YAML"** button
2. Paste your YAML into the text area
3. Click **"Load Diagram"**

### Step 3: Customize & Explore

- **Drag tables** to rearrange them
- **Change theme** using the theme dropdown
- **Zoom in/out** with the + and - buttons (or keyboard)
- **Export** your diagram as PNG, SVG, or SQL

## 🎨 Common Tasks

### Change Theme

```
Header → Theme dropdown → Select your theme
```

### Export as PNG

```
Header → 🖼️ PNG button
```

### Optimize Layout

```
Header → ⚡ Optimize button
Or press 'O' key
```

### Fit to Screen

```
Click ⛶ button (bottom right)
Or press 'F' key
```

### Toggle View Mode

```
Header → 👁️ View button
Or press 'V' key
```

## ⌨️ Essential Keyboard Shortcuts

| Key | Action                      |
| --- | --------------------------- |
| `+` | Zoom in                     |
| `-` | Zoom out                    |
| `0` | Reset zoom                  |
| `F` | Fit to screen               |
| `O` | Optimize layout             |
| `V` | Toggle detailed/simple view |
| `?` | Show keyboard shortcuts     |

## 📊 Example Use Cases

### 1. Database Design

Design your database schema visually before writing SQL.

### 2. Documentation

Generate visual documentation for existing databases.

### 3. Team Collaboration

Share diagrams via URL or export as images for presentations.

### 4. SQL Generation

Export your diagram as SQL DDL for instant database creation.

## 🎯 Next Steps

Once you're comfortable with the basics:

1. **Try grouping tables**:

    ```yaml
    groups:
        core:
            name: 'Core Tables'
            tables: ['users', 'posts']
            color: '#4a9eff'
    ```

2. **Experiment with layouts**:
    - Grid (default)
    - Circular
    - Hierarchical
    - Hierarchical (ELK): layered layout from the Eclipse Layout Kernel, loaded on first use

3. **Explore export options**:
    - PNG for presentations
    - SVG for scalable graphics
    - SQL for database creation

4. **Customize spacing**:
    - Compact for many tables
    - Normal (default)
    - Wide for better readability

## 💡 Tips & Tricks

### Tip 1: Auto-save

Your work is automatically saved to browser storage every 30 seconds.

### Tip 2: Shareable URLs

Generate a shareable URL that includes your diagram data - perfect for collaboration!

### Tip 3: Pan & Zoom

- Click and drag on empty space to pan
- Use mouse wheel to zoom (with Ctrl/Cmd)
- Double-click a table to focus on it

### Tip 4: Quick Toggle

Each table has a toggle button (top-right corner) to switch between detailed and simple view for just that table.

### Tip 5: Keyboard First

Almost everything can be done with keyboard shortcuts - press `?` to see them all!

## 🆘 Troubleshooting

### Diagram doesn't appear?

- Check browser console (F12) for errors
- Validate your YAML syntax
- Make sure all referenced tables exist

### Can't export PNG?

PNG export requires the html2canvas library. It will notify you if it's missing.

### Performance slow?

- Use **Simple View** (press `V`)
- Enable **Compact spacing**
- Use fewer tables per diagram

### YAML errors?

Common issues:

- Missing required fields (`name`, `type`)
- Incorrect indentation (use 2 spaces)
- Referenced table doesn't exist
- Missing columns array

## 📖 Learn More

- **Full Documentation**: See `README.md`
- **YAML Schema**: Detailed schema in `README.md`
- **Examples**: Click "Sample" button for working examples
- **Architecture**: Check `README.md` for technical details

## 🤝 Need Help?

- Check the keyboard shortcuts panel (`?` key)
- Review the sample YAML for correct format
- See `README.md` for detailed documentation
- Open an issue on GitHub for bugs or questions

---

**Ready to build something awesome? Let's go!** 🚀
