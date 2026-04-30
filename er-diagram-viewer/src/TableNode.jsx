// src/TableNode.jsx
import React, { useState } from 'react';
import { Handle, Position } from 'reactflow';
import { Card, CardHeader, CardContent, Typography, Box, IconButton, Tooltip } from '@mui/material';
import { Visibility, VisibilityOff } from '@mui/icons-material';

const iconStyles = {
  pk: { color: '#ffd700', content: '🔑' },
  fk: { color: '#ff6b6b', content: '🔗' },
};

export default function TableNode({ data }) {
  const [isDetailed, setIsDetailed] = useState(false);

  return (
    <Card sx={{ 
      minWidth: 220, 
      maxWidth: 350,
      borderColor: 'primary.main',
      boxShadow: 3,
    }}>
      <Handle type="source" position={Position.Top} />
      <Handle type="source" position={Position.Right} />
      <Handle type="source" position={Position.Bottom} />
      <Handle type="source" position={Position.Left} />
      
      <CardHeader
        title={data.label}
        titleTypographyProps={{ fontWeight: 'bold' }}
        sx={{ backgroundColor: 'primary.main', color: 'primary.contrastText', py: 1 }}
        action={
          <Tooltip title={isDetailed ? "Simple View" : "Detailed View"}>
            <IconButton size="small" onClick={() => setIsDetailed(!isDetailed)} sx={{ color: 'primary.contrastText' }}>
              {isDetailed ? <VisibilityOff /> : <Visibility />}
            </IconButton>
          </Tooltip>
        }
      />
      <CardContent sx={{ p: 1, '&:last-child': { pb: 1 } }}>
        {data.columns?.map((col) => (
          <Box
            key={col.name}
            sx={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              py: 0.5,
              borderBottom: '1px solid',
              borderColor: 'borderColor',
              '&:last-child': { border: 0 }
            }}
          >
            <Box>
              <Typography variant="body2" component="span">
                {col.primary_key && <span title="Primary Key">{iconStyles.pk.content} </span>}
                {col.foreign_key && <span title="Foreign Key">{iconStyles.fk.content} </span>}
                {col.name}
              </Typography>
              {isDetailed && col.description && (
                <Typography variant="caption" display="block" color="text.secondary" sx={{ fontStyle: 'italic' }}>
                  {col.description}
                </Typography>
              )}
            </Box>
            {isDetailed && <Typography variant="caption" color="text.secondary">{col.type}</Typography>}
          </Box>
        ))}
      </CardContent>
    </Card>
  );
}