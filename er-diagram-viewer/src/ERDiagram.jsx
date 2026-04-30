// src/ERDiagram.jsx
import React, { useEffect, useMemo } from 'react';
import ReactFlow, { useNodesState, useEdgesState, Controls, Background } from 'reactflow';
import 'reactflow/dist/style.css';
import jsyaml from 'js-yaml';
import TableNode from './TableNode';

const nodeTypes = { table: TableNode };

// Layouting function to arrange nodes in a grid
const getLayoutedElements = (nodes, edges) => {
  if (nodes.length === 0) return { nodes, edges };
  const nodesPerRow = Math.ceil(Math.sqrt(nodes.length));
  nodes.forEach((node, i) => {
    node.position = {
      x: (i % nodesPerRow) * 400,
      y: Math.floor(i / nodesPerRow) * 250,
    };
  });
  return { nodes, edges };
};

export default function ERDiagram({ yamlString }) {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);

  const parsedData = useMemo(() => {
    try {
      return jsyaml.load(yamlString);
    } catch (e) {
      console.error("YAML Parsing Error:", e);
      return null;
    }
  }, [yamlString]);

  useEffect(() => {
    if (parsedData && parsedData.tables) {
      const initialNodes = Object.keys(parsedData.tables).map((tableName) => ({
        id: tableName,
        type: 'table',
        data: { label: tableName, ...parsedData.tables[tableName] },
        position: { x: 0, y: 0 },
      }));

      const initialEdges = [];
      Object.entries(parsedData.tables).forEach(([tableName, tableData]) => {
        tableData.columns?.forEach((col) => {
          if (col.foreign_key) {
            initialEdges.push({
              id: `edge-${tableName}-${col.name}`,
              source: tableName,
              target: col.foreign_key.table,
              type: 'smoothstep',
              animated: true,
              label: col.foreign_key.cardinality,
            });
          }
        });
      });

      const { nodes: layoutedNodes, edges: layoutedEdges } = getLayoutedElements(initialNodes, initialEdges);
      setNodes(layoutedNodes);
      setEdges(layoutedEdges);
    }
  }, [parsedData, setNodes, setEdges]);
  
  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      nodeTypes={nodeTypes}
      fitView
      style={{ background: (theme) => theme.palette.background.default }}
    >
      <Controls />
      <Background />
    </ReactFlow>
  );
}