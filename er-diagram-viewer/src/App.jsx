// src/App.jsx
import React, { useState, useMemo } from 'react';
import { ThemeProvider, CssBaseline, Box, AppBar, Toolbar, Typography, Select, MenuItem, Button, FormControl, InputLabel } from '@mui/material';
import ERDiagram from './ERDiagram';
import { themes } from './theme';

const sampleYaml = `
groups:
  core:
    name: "Core Tables"
    tables: ["factors", "factor_sub_types", "units"]
  user_management:
    name: "User Management"
    tables: ["users", "sessions", "museum_user_bridge"]
tables:
  factors:
    description: "Main emission factors table"
    columns:
      - { name: factor_unit_code, type: VARCHAR(10), primary_key: true }
      - { name: factor_type_code, type: VARCHAR(10), foreign_key: { table: factor_sub_types, column: factor_type_code, cardinality: "many-to-one" } }
      - { name: input_unit, type: VARCHAR(20), foreign_key: { table: units, column: input_unit, cardinality: "many-to-one" } }
  factor_sub_types:
    description: "Factor type definitions"
    columns:
      - { name: factor_type_code, type: VARCHAR(10), primary_key: true }
  units:
    description: "Measurement units reference"
    columns:
      - { name: input_unit, type: VARCHAR(20), primary_key: true }
  usage:
    description: "Usage tracking data"
    columns:
      - { name: usage_id, type: INTEGER, primary_key: true }
      - { name: factor_unit_code, type: VARCHAR(10), foreign_key: { table: factors, column: factor_unit_code, cardinality: "many-to-one" } }
      - { name: museum_code, type: VARCHAR(10), foreign_key: { table: museums, column: museum_code, cardinality: "many-to-one" } }
      - { name: username, type: VARCHAR(50), foreign_key: { table: users, column: username, cardinality: "many-to-one" } }
  museums:
    description: "Museum information"
    columns:
      - { name: museum_code, type: VARCHAR(10), primary_key: true }
  users:
    description: "System user accounts"
    columns:
      - { name: username, type: VARCHAR(50), primary_key: true }
  sessions:
    description: "User session management"
    columns:
      - { name: session_id, type: VARCHAR(128), primary_key: true }
      - { name: username, type: VARCHAR(50), foreign_key: { table: users, column: username, cardinality: "many-to-one" } }
  museum_user_bridge:
    description: "Museum-user relationship"
    columns:
      - { name: mu_bridge_id, type: INTEGER, primary_key: true }
      - { name: museum_code, type: VARCHAR(10), foreign_key: { table: museums, column: museum_code, cardinality: "many-to-one" } }
      - { name: username, type: VARCHAR(50), foreign_key: { table: users, column: username, cardinality: "many-to-one" } }
`;

export default function App() {
  const [themeName, setThemeName] = useState('dark');
  const [yamlString, setYamlString] = useState(sampleYaml);

  const activeTheme = useMemo(() => themes[themeName], [themeName]);

  const handleLoadSample = () => {
    // In a real app, you'd open a modal with an editor
    // For simplicity, we just reload the sample data
    setYamlString(sampleYaml);
    alert("Sample YAML loaded. You can edit it in src/App.jsx to see live changes.");
  };

  return (
    <ThemeProvider theme={activeTheme}>
      <CssBaseline />
      <Box sx={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
        <AppBar position="static" color="default" elevation={1}>
          <Toolbar>
            <Typography variant="h6" sx={{ flexGrow: 1 }}>
              ER Diagram Viewer (React Version)
            </Typography>
            <FormControl size="small" sx={{ m: 1, minWidth: 120 }}>
              <InputLabel>Theme</InputLabel>
              <Select value={themeName} label="Theme" onChange={(e) => setThemeName(e.target.value)}>
                {Object.keys(themes).map(name => (
                  <MenuItem key={name} value={name}>{name.charAt(0).toUpperCase() + name.slice(1)}</MenuItem>
                ))}
              </Select>
            </FormControl>
            <Button variant="contained" onClick={handleLoadSample}>Load Sample</Button>
          </Toolbar>
        </AppBar>
        <Box sx={{ flexGrow: 1, height: 'calc(100vh - 64px)' }}>
          <ERDiagram yamlString={yamlString} />
        </Box>
      </Box>
    </ThemeProvider>
  );
}