export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      blocks: {
        Row: {
          blocked_id: string
          blocker_id: string
          created_at: string
        }
        ComputedFields: never
        Insert: {
          blocked_id: string
          blocker_id: string
          created_at?: string
        }
        Update: {
          blocked_id?: string
          blocker_id?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "blocks_blocked_id_fkey"
            columns: ["blocked_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blocks_blocker_id_fkey"
            columns: ["blocker_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      liveness_challenges: {
        Row: {
          challenge_code: string
          confidence: number | null
          created_at: string
          expires_at: string
          failure_reason: string | null
          gesture: string
          id: string
          provider: string | null
          selfie_deleted_at: string | null
          status: string
          storage_path: string | null
          user_id: string
          verified_at: string | null
        }
        Insert: {
          challenge_code: string
          confidence?: number | null
          created_at?: string
          expires_at: string
          failure_reason?: string | null
          gesture: string
          id?: string
          provider?: string | null
          selfie_deleted_at?: string | null
          status?: string
          storage_path?: string | null
          user_id: string
          verified_at?: string | null
        }
        Update: {
          challenge_code?: string
          confidence?: number | null
          created_at?: string
          expires_at?: string
          failure_reason?: string | null
          gesture?: string
          id?: string
          provider?: string | null
          selfie_deleted_at?: string | null
          status?: string
          storage_path?: string | null
          user_id?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "liveness_challenges_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      media_capsules: {
        Row: {
          caption: string
          created_at: string
          duration_sec: number | null
          id: string
          match_id: string
          media_type: string
          owner_id: string
          required_turns: number
          storage_path: string
          unlocked_at: string | null
        }
        Insert: {
          caption?: string
          created_at?: string
          duration_sec?: number | null
          id?: string
          match_id: string
          media_type: string
          owner_id: string
          required_turns?: number
          storage_path: string
          unlocked_at?: string | null
        }
        Update: {
          caption?: string
          created_at?: string
          duration_sec?: number | null
          id?: string
          match_id?: string
          media_type?: string
          owner_id?: string
          required_turns?: number
          storage_path?: string
          unlocked_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "media_capsules_match_id_fkey"
            columns: ["match_id"]
            isOneToOne: false
            referencedRelation: "matches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "media_capsules_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      matches: {
        Row: {
          blind_messages_count: number
          created_at: string
          expires_at: string
          extended: boolean
          id: string
          is_blind: boolean
          mode: string
          user_a: string
          user_b: string
        }
        ComputedFields: never
        Insert: {
          blind_messages_count?: number
          created_at?: string
          expires_at?: string
          extended?: boolean
          id?: string
          is_blind?: boolean
          mode?: string
          user_a: string
          user_b: string
        }
        Update: {
          blind_messages_count?: number
          created_at?: string
          expires_at?: string
          extended?: boolean
          id?: string
          is_blind?: boolean
          mode?: string
          user_a?: string
          user_b?: string
        }
        Relationships: [
          {
            foreignKeyName: "matches_user_a_fkey"
            columns: ["user_a"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "matches_user_b_fkey"
            columns: ["user_b"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          audio_sec: number | null
          audio_url: string | null
          card_payload: Json | null
          content: string
          created_at: string
          id: string
          image_url: string | null
          loved: boolean
          match_id: string
          post_quote: Json | null
          read_at: string | null
          sender_id: string
        }
        ComputedFields: never
        Insert: {
          audio_sec?: number | null
          audio_url?: string | null
          card_payload?: Json | null
          content: string
          created_at?: string
          id?: string
          image_url?: string | null
          loved?: boolean
          match_id: string
          post_quote?: Json | null
          read_at?: string | null
          sender_id: string
        }
        Update: {
          audio_sec?: number | null
          audio_url?: string | null
          card_payload?: Json | null
          content?: string
          created_at?: string
          id?: string
          image_url?: string | null
          loved?: boolean
          match_id?: string
          post_quote?: Json | null
          read_at?: string | null
          sender_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_match_id_fkey"
            columns: ["match_id"]
            isOneToOne: false
            referencedRelation: "matches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      post_comments: {
        Row: {
          author_id: string
          created_at: string
          id: string
          post_id: string
          text: string
        }
        ComputedFields: never
        Insert: {
          author_id: string
          created_at?: string
          id?: string
          post_id: string
          text: string
        }
        Update: {
          author_id?: string
          created_at?: string
          id?: string
          post_id?: string
          text?: string
        }
        Relationships: [
          {
            foreignKeyName: "post_comments_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_comments_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      post_likes: {
        Row: {
          created_at: string
          post_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "post_likes_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_likes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      posts: {
        Row: {
          activity_tag: string | null
          author_id: string
          created_at: string
          id: string
          image_url: string | null
          text: string
        }
        ComputedFields: never
        Insert: {
          activity_tag?: string | null
          author_id: string
          created_at?: string
          id?: string
          image_url?: string | null
          text: string
        }
        Update: {
          activity_tag?: string | null
          author_id?: string
          created_at?: string
          id?: string
          image_url?: string | null
          text?: string
        }
        Relationships: [
          {
            foreignKeyName: "posts_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      post_invites: {
        Row: {
          created_at: string
          id: string
          match_id: string | null
          note: string
          post_author_id: string
          post_id: string
          requester_id: string
          responded_at: string | null
          status: string
        }
        Insert: {
          created_at?: string
          id?: string
          match_id?: string | null
          note?: string
          post_author_id: string
          post_id: string
          requester_id: string
          responded_at?: string | null
          status?: string
        }
        Update: {
          created_at?: string
          id?: string
          match_id?: string | null
          note?: string
          post_author_id?: string
          post_id?: string
          requester_id?: string
          responded_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "post_invites_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_invites_post_author_id_fkey"
            columns: ["post_author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_invites_requester_id_fkey"
            columns: ["requester_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "post_invites_match_id_fkey"
            columns: ["match_id"]
            isOneToOne: false
            referencedRelation: "matches"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          age: number
          avatar_url: string | null
          bio: string
          city: string
          created_at: string
          id: string
          mbti: string
          nickname: string
          photo_urls: string[]
          plan: string
          plan_expires_at: string | null
          privacy: NonNullable<Json>
          prompt_a: string
          prompt_q: string
          soul_profile: NonNullable<Json>
          tags: string[]
          trust: number
          updated_at: string
          verified: boolean
          verified_at: string | null
          wallet_address: string | null
          warmth: number
        }
        ComputedFields: never
        Insert: {
          age?: number
          avatar_url?: string | null
          bio?: string
          city?: string
          created_at?: string
          id: string
          mbti?: string
          nickname?: string
          photo_urls?: string[]
          plan?: string
          plan_expires_at?: string | null
          privacy?: NonNullable<Json>
          prompt_a?: string
          prompt_q?: string
          soul_profile?: NonNullable<Json>
          tags?: string[]
          trust?: number
          updated_at?: string
          verified?: boolean
          verified_at?: string | null
          wallet_address?: string | null
          warmth?: number
        }
        Update: {
          age?: number
          avatar_url?: string | null
          bio?: string
          city?: string
          created_at?: string
          id?: string
          mbti?: string
          nickname?: string
          photo_urls?: string[]
          plan?: string
          plan_expires_at?: string | null
          privacy?: NonNullable<Json>
          prompt_a?: string
          prompt_q?: string
          soul_profile?: NonNullable<Json>
          tags?: string[]
          trust?: number
          updated_at?: string
          verified?: boolean
          verified_at?: string | null
          wallet_address?: string | null
          warmth?: number
        }
        Relationships: []
      }
      swipes: {
        Row: {
          created_at: string
          kind: string
          mode: string
          swiper_id: string
          target_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          kind: string
          mode?: string
          swiper_id: string
          target_id: string
        }
        Update: {
          created_at?: string
          kind?: string
          mode?: string
          swiper_id?: string
          target_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "swipes_swiper_id_fkey"
            columns: ["swiper_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "swipes_target_id_fkey"
            columns: ["target_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      get_reply_pace_percentiles: {
        Args: { target_user_ids?: string[] | null }
        Returns: {
          user_id: string
          pace_tier: string
          pace_quantile: number
        }[]
      }
      respond_to_post_invite: {
        Args: { p_invite_id: string; p_decision: string }
        Returns: {
          invite_id: string
          status: string
          match_id: string | null
          post_id: string
          requester_id: string
        }[]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
